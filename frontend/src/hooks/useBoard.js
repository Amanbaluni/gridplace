import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createBoardFile } from "../services/boardFile.js";
import {
  adoptRevision,
  cancelPending,
  isHoldingExcluded,
  isQuarantined,
  loadBoard,
  saveBoard,
  subscribeSaveState,
  subscribeWipe,
} from "../services/persistence.js";
import { startSync } from "../services/syncChannel.js";
import {
  HISTORY,
  STEPS,
  addToBoard,
  applyLayoutChange,
  buildBoard,
  clearBoard,
  coverage,
  createArtId,
  removeArtFromBoard,
  sameBoard,
  tidyBoard,
} from "../board/state/boardReducer.js";
import { isValidArt, splitByRoom } from "../utils/artValidation.js";
import { planAdditions } from "../utils/artDuplicates.js";
import { formatMemory, projectMemory } from "../board/model/memory.js";
import { useLatest } from "./useLatest.js";
import { computeRects, reconcile, refitTree, unrefitTree } from "../utils/layout.js";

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
  const syncRef = useRef(null);
  const [adoption, setAdoption] = useState(null);   // { label, rev } of a board another tab replaced
  useEffect(() => { boardRef.current = board; }, [board]);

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

  // Started before the save effect below, so this tab's first write can be announced.
  useEffect(() => {
    const sync = startSync({ onRemote: applyRemote });
    syncRef.current = sync;
    return () => {
      sync.stop();
      syncRef.current = null;
    };
  }, [applyRemote]);

  // Every successful write is announced, not just the ones the save effect makes: a retry after a
  // failed save (`retrySave`) also makes this tab the newest writer, and the other tabs must hear it.
  const published = useRef(0);
  useEffect(() => subscribeSaveState((state) => {
    if (!state.ok || state.rev <= published.current) return;
    published.current = state.rev;
    syncRef.current?.publish(state.rev);
  }), []);

  // A board removed here (an expired board, or a quarantine the user discarded) is removed for the
  // other tabs too, straight away.
  useEffect(() => subscribeWipe(() => syncRef.current?.publishWipe()), []);

  // A board that came from another tab is already saved: writing it back would only start a ping-pong
  // between the tabs. A quarantined board is never overwritten either, and neither are the arts that
  // the load had to leave out until the user has seen them.
  const adopted = useRef(null);
  const failing = useRef(false);   // so a streak of failed saves warns once, not at every drag
  const persist = useCallback(() => {
    if (isQuarantined() || isHoldingExcluded()) return false;
    const current = boardRef.current;
    const saved = saveBoard({ arts: current.arts, layout: current.home, ratio: current.homeRatio });
    if (!saved && !failing.current) saveFailedRef.current?.();
    failing.current = !saved;
    return saved;
  }, [saveFailedRef]);

  useEffect(() => {
    if (board === adopted.current) return;
    persist();
  }, [board, persist]);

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
  const addArts = (newArts, restore) => {
    if (!newArts.every((art) => isValidArt({ ...art, _id: "new" }))) throw new Error("An art can't be placed on the canvas.");
    const currentBoard = boardRef.current;
    const plan = planAdditions(currentBoard.arts, newArts);
    const reuseIds = !currentBoard.arts.length && !!restore?.layout;   // the saved layout knows the arts by id
    const candidates = newArts
      .map((art, i) => (plan[i].duplicateOf ? null : { ...art, name: plan[i].finalName, _id: (reuseIds && art._id) || createArtId() }))
      .filter(Boolean);
    const fresh = splitByRoom(currentBoard.arts, candidates).fits.map((i) => candidates[i]);
    // Whole-batch memory guard, planned against the committed board: if the projected total is over
    // this device's limit nothing is added (no partial import), including when the existing board is
    // already over the limit — adding can only grow it. Existing arts are never removed here.
    if (fresh.length) {
      const projected = projectMemory(currentBoard.arts, fresh);
      if (projected.usedBytes > projected.limit) {
        throw new Error(
          `Not enough memory: adding these arts would use ${formatMemory(projected.usedBytes)} of the ${formatMemory(projected.limit)} limit (${formatMemory(projected.overBytes)} over). Remove some arts first — nothing was added.`,
        );
      }
    }
    if (fresh.length) {
      commit((current) => addToBoard(current, fresh, { restore }), STEPS.add);
    }
    return { added: fresh.length, skipped: newArts.length - fresh.length };
  };

  // Would adding these move or resize any art that is already in the free layout?
  const changesLayout = (newArts) => {
    const currentBoard = boardRef.current;
    if (!currentBoard.arts.length) return false;
    const plan = planAdditions(currentBoard.arts, newArts);
    const fresh = newArts.filter((_, i) => !plan[i].duplicateOf).map((art, i) => ({ ...art, _id: `preview-${i}` }));
    const before = computeRects(currentBoard.home);
    const after = computeRects(reconcile(currentBoard.home, [...currentBoard.arts, ...fresh], currentBoard.homeRatio));
    return [...before].some(([id, r]) => {
      const next = after.get(id);
      return !next || ["x", "y", "w", "h"].some((side) => Math.abs(next[side] - r[side]) > 1e-6);
    });
  };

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

  // The whole board as JSON text, ready to be saved as a file.
  const exportBoard = () => {
    const latest = boardRef.current;
    return createBoardFile({ arts: latest.arts, layout: latest.home, ratio: latest.homeRatio });
  };

  const undoStep = past.length ? past[past.length - 1].step : null;   // what Undo would undo, or null
  return {
    arts: board.arts,
    tree,
    addArts,
    changesLayout,
    removeArt,
    removeAll,
    updateLayout,
    tidy,
    undo,
    undoStep,
    exportBoard,
    saveNow,
    shownCoverage,
    refitLost,
    adoption,
    dismissAdoption,
  };
}
