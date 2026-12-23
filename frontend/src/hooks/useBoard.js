import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createBoardFile } from "../services/boardFile.js";
import {
  adoptRevision,
  cancelPending,
  isHoldingExcluded,
  isQuarantined,
  loadBoard,
  saveBoard,
} from "../services/persistence.js";
import { useBoardSync } from "./useBoardSync.js";
import {
  HISTORY,
  STEPS,
  addToBoard,
  applyLayoutChange,
  buildBoard,
  clearBoard,
  coverage,
  planBoardAdditions,
  removeArtFromBoard,
  sameBoard,
  tidyBoard,
} from "../board/state/boardReducer.js";
import { useLatest } from "./useLatest.js";
import { refitTree, unrefitTree } from "../board/model/layout/refit.js";
import { MAX_FILE_BYTES } from "../board/model/limits.js";

// Owns the arts and the layout, keeps both saved, remembers earlier states for undo, and adopts a
// newer board written by another tab. `viewportRatio` is the window's width / height; the board
// always fills the window. `onSaveFailed()` is called when the browser starts refusing to store the
// board (full, or blocked in private browsing), because then it would be lost on reload.
export function useBoard(viewportRatio, onSaveFailed) {
  // the board and the earlier boards Undo can go back to, as { board, step }, oldest first
  const [{ board, past }, setState] = useState(() => ({ board: buildBoard(loadBoard(), viewportRatio), past: [] }));
  const ratioRef = useLatest(viewportRatio);   // event handlers read the latest window shape from here
  const saveFailedRef = useLatest(onSaveFailed);
  // Commands must plan against the latest committed document, not the one this render happened to
  // see: a fast second add or another tab's write can land between two clicks (R4, R6).
  const boardRef = useRef(board);
  const [adoption, setAdoption] = useState(null);   // { label, rev } of a board another tab replaced
  useLayoutEffect(() => { boardRef.current = board; }, [board]);

  // the layout that is shown: the saved one, fitted to the current window
  const tree = useMemo(
    () => refitTree(board.home, board.homeRatio, viewportRatio),
    [board.home, board.homeRatio, viewportRatio],
  );
  const homeCoverage = useMemo(() => coverage(board.home), [board.home]);
  const shownCoverage = useMemo(() => coverage(tree), [tree]);
  // True when a saved layout made for another window shape now fills much less of the screen. The
  // layout is deliberately not reflowed on resize (that would destroy the saved arrangement), so the
  // page offers a one-click, undoable "Tidy to fit" instead.
  const refitLost = useMemo(() => (
    board.homeRatio > 0
    && Math.abs(viewportRatio - board.homeRatio) > 0.05
    && homeCoverage > 0.05
    && shownCoverage < homeCoverage * 0.9
    && shownCoverage < 0.6
  ), [board.homeRatio, viewportRatio, homeCoverage, shownCoverage]);

  // Another tab wrote a newer board: last write wins. The replaced document stays in the in-memory
  // undo stack, and the page names the tab in a notice.
  const applyRemote = useCallback(({ board: remote, rev, label }) => {
    const next = buildBoard(remote ?? { arts: [], layout: null, ratio: null }, ratioRef.current);
    if (sameBoard(boardRef.current, next)) {
      adoptRevision(rev);   // same content, newer revision: adopt silently
      return;
    }
    cancelPending();        // a failed local write would otherwise overwrite the new board later
    adopted.current = next;
    setState((current) => ({
      board: next,
      past: [...current.past.slice(-(HISTORY - 1)), { board: current.board, step: STEPS.replaced }],
    }));
    boardRef.current = next;
    setAdoption({ label: label || "another tab", rev });
  }, [ratioRef]);

  const adopted = useRef(null);   // the board another tab handed us (already saved; see useBoardSync)
  const failing = useRef(false);   // so a streak of failed saves warns once, not at every drag
  const persist = useCallback(() => {
    if (isQuarantined() || isHoldingExcluded()) return false;
    const current = boardRef.current;
    const saved = saveBoard({ arts: current.arts, layout: current.home, ratio: current.homeRatio });
    if (!saved && !failing.current) saveFailedRef.current?.();
    failing.current = !saved;
    return saved;
  }, [saveFailedRef]);

  // Cross-tab sync + save-on-change effects, started before any save can run so this tab's first
  // write can be announced.
  useBoardSync({ board, adopted, persist, applyRemote });

  // Saves what is on screen now. Used when a hold ends (the "not loaded" arts have been seen), so the
  // board does not wait for the next edit before the excluded entries leave storage.
  const saveNow = useCallback(() => { persist(); }, [persist]);

  // Every change goes through here so it can be undone. `change(current)` returns the next board.
  // The next board is computed from the ref *outside* the state updater: an updater may be replayed
  // or thrown away under StrictMode, and the ref is what the next command plans against (R4).
  const commit = useCallback((change, step) => {
    setAdoption(null);
    const current = boardRef.current;
    const next = change(current);
    if (next === current) return;
    boardRef.current = next;
    setState((state) => ({
      board: next,
      past: [...state.past.slice(-(HISTORY - 1)), { board: current, step }],
    }));
  }, []);

  // Adds several arts at once. Arts that repeat one already on the board (or an earlier one in the
  // list) are skipped; arts that only share a name get a number added; nothing goes past the board's
  // limits (checked again at commit). `restore` is the { layout, ratio } of a backup: on an empty
  // board the arts go back where they were. Returns { added, skipped }. Throws, adding nothing, if
  // an art can't be placed.
  const addArts = useCallback((newArts, restore, snapSources) => {
    const { fresh, skipped, snapSources: committedSources } = planBoardAdditions(boardRef.current, newArts, restore, undefined, snapSources);
    if (fresh.length) {
      commit((current) => addToBoard(current, fresh, { restore }), STEPS.add);
    }
    return { added: fresh.length, skipped, arts: fresh, snapSources: committedSources };
  }, [commit]);



  // Empties the board. `name` is what the undo question calls what was removed.
  const removeAll = useCallback((name) => {
    commit(clearBoard, { ...STEPS.clear, name });
  }, [commit]);

  // Removing an art leaves its space free; reconcile drops it from the layout.
  const removeArt = useCallback((id, name) => {
    commit((current) => removeArtFromBoard(current, id), { ...STEPS.remove, name });   // the name is for asking about restoring it
  }, [commit]);

  // The user finished dragging or resizing an art: the layout they see becomes the saved one.
  // `change` says which art was dragged and how: { id, type: "move" | "resize" }.
  // The gesture ran on the refitted view, so it is mapped back into `homeRatio` coordinates first:
  // committing the shown tree together with the current window ratio would bake the shrink of a
  // narrower window into the saved layout, and every later rotate would shrink it again.
  const updateLayout = useCallback((shown, change) => {
    commit((current) => applyLayoutChange(current, unrefitTree(shown, current.homeRatio, ratioRef.current), current.homeRatio), { ...STEPS.layout, ...change });
  }, [commit, ratioRef]);

  // Packs every art tightly again for the current window.
  const tidy = useCallback(() => {
    commit((current) => tidyBoard(current, ratioRef.current), STEPS.tidy);
  }, [commit, ratioRef]);

  const undo = useCallback(() => {
    setAdoption(null);
    // Pure updater: the ref catches up in the effect above, before any later command can run.
    setState((current) => {
      const last = current.past[current.past.length - 1];
      if (!last) return current;
      return { board: last.board, past: current.past.slice(0, -1) };
    });
  }, []);

  const dismissAdoption = useCallback(() => setAdoption(null), []);

  // The whole board as JSON text, ready to be saved as a file. Snapped
  // templates (for art stats) ride along compressed when they fit the file
  // cap; if they don't, the board still exports without them (flagged).
  const exportBoard = useCallback(async () => {
    const latest = boardRef.current;
    const base = { arts: latest.arts, layout: latest.home, ratio: latest.homeRatio };
    let collectFailed = false;
    try {
      const { collectStatsTemplates } = await import("../services/statsTransfer.js");
      const statsTemplates = await collectStatsTemplates(latest.arts);
      if (statsTemplates.length) {
        const text = createBoardFile({ ...base, statsTemplates });
        if (new TextEncoder().encode(text).length <= MAX_FILE_BYTES) return { text, templatesOmitted: false };
        return { text: createBoardFile(base), templatesOmitted: true };
      }
    } catch (err) {
      console.error("Template export failed, exporting board only:", err);
      collectFailed = true;
    }
    // A failed collection may have omitted templates that exist: don't claim a complete export.
    return { text: createBoardFile(base), templatesOmitted: collectFailed && latest.arts.length > 0 };
  }, []);

  const undoStep = past.length ? past[past.length - 1].step : null;   // what Undo would undo, or null
  return {
    arts: board.arts,
    tree,
    home: board.home,   // the saved free layout as-is (the upload dialog checks new arts against it)
    addArts,
    removeArt,
    removeAll,
    updateLayout,
    tidy,
    undo,
    undoStep,
    homeRatio: board.homeRatio,
    exportBoard,
    saveNow,
    shownCoverage,
    refitLost,
    adoption,
    dismissAdoption,
  };
}
