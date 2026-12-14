import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadBoard, saveBoard, watchBoard } from "../services/boardStorage.js";
import { createBoardFile } from "../services/boardFile.js";
import { isValidArt, splitByRoom } from "../utils/artValidation.js";
import { useLatest } from "./useLatest.js";
import { planAdditions, sameSpot } from "../utils/artDuplicates.js";
import { DEFAULT_BOARD_RATIO, computeRects, parseTree, reconcile, refitTree, tidyTree } from "../utils/layout.js";

const createArtId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const HISTORY = 30;   // how many steps Ctrl+Z can go back

// What each undoable change is called. `freeOnly` marks changes to the free layout alone: they stay
// invisible while another arrangement is showing, so undoing one there needs to say what happened.
const STEPS = {
  add: { label: "Add arts" },
  remove: { label: "Delete art", restores: true },
  layout: { label: "Move / resize", freeOnly: true },
  tidy: { label: "Tidy", freeOnly: true },
  clear: { label: "Delete all", restores: true },
};

// The board is { arts, home, homeRatio }. `home` is the free layout exactly as it was last made, and
// `homeRatio` the window shape (width / height) it was made for. When the window changes shape the
// layout that is SHOWN is worked out from `home` (see `tree` below); `home` itself only changes when
// the user does something (drag, resize, add, remove, tidy). That is why rotating a phone or dragging
// the window edge never shrinks the arts for good: the way back is always intact.
function buildBoard({ arts, layout, ratio }, viewportRatio) {
  const homeRatio = layout ? (ratio ?? DEFAULT_BOARD_RATIO) : viewportRatio;
  const home = reconcile(parseTree(layout), arts, homeRatio);
  return { arts, home, homeRatio };
}

// How much of the board the layout fills. Rects are fractions of the board's width / height, so
// `w * h` is already the fraction of the whole board, whatever shape the board has.
function coverage(tree) {
  let used = 0;
  for (const r of computeRects(tree).values()) used += r.w * r.h;
  return Math.min(1, used);
}

// Owns the arts and the layout, keeps both saved, and remembers earlier states for undo.
// `viewportRatio` is the window's width / height; the board always fills the window.
// `onSaveFailed()` is called when the browser starts refusing to store the board (full, or blocked in
// private browsing), because then it would be lost on reload.
export function useBoard(viewportRatio, onSaveFailed) {
  // the board and the earlier boards Undo can go back to, as { board, step }, oldest first
  const [{ board, past }, setState] = useState(() => ({ board: buildBoard(loadBoard(), viewportRatio), past: [] }));
  const ratioRef = useLatest(viewportRatio);   // event handlers read the latest window shape from here
  const saveFailedRef = useLatest(onSaveFailed);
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

  // A board that came from another tab is already saved: writing it back would only start a ping-pong
  // between the tabs.
  const adopted = useRef(null);
  const failing = useRef(false);   // so a streak of failed saves warns once, not at every drag
  useEffect(() => {
    if (board === adopted.current) return;
    const saved = saveBoard({ arts: board.arts, layout: board.home, ratio: board.homeRatio });
    if (!saved && !failing.current) saveFailedRef.current?.();
    failing.current = !saved;
  }, [board, saveFailedRef]);

  // Another tab of the app changed the saved board: show that one, so a later save here can't overwrite
  // it. (Undo can't cross over, so its history starts again.)
  useEffect(() => watchBoard((saved) => {
    const next = buildBoard(saved, ratioRef.current);
    adopted.current = next;
    setState({ board: next, past: [] });
  }), [ratioRef]);

  // Every change goes through here so it can be undone. `change(current)` returns the next board.
  const commit = useCallback((change, step) => {
    setState((current) => {
      const next = change(current.board);
      if (next === current.board) return current;
      return { board: next, past: [...current.past.slice(-(HISTORY - 1)), { board: current.board, step }] };
    });
  }, []);

  // Adds several arts at once. Arts that repeat one already on the board (or an earlier one in the
  // list) are skipped; arts that only share a name get a number added; nothing goes past the board's
  // limits (see splitByRoom). `restore` is the { layout, ratio } of a backup: on an empty board the
  // arts go back where they were. Returns { added, skipped }. Throws, adding nothing, if an art
  // can't be placed.
  const addArts = (newArts, restore) => {
    if (!newArts.every((art) => isValidArt({ ...art, _id: "new" }))) throw new Error("An art can't be placed on the canvas.");
    const plan = planAdditions(board.arts, newArts);
    const reuseIds = !board.arts.length && !!restore?.layout;   // the saved layout knows the arts by id
    const candidates = newArts
      .map((art, i) => (plan[i].duplicateOf ? null : { ...art, name: plan[i].finalName, _id: (reuseIds && art._id) || createArtId() }))
      .filter(Boolean);
    const fresh = splitByRoom(board.arts, candidates).fits.map((i) => candidates[i]);
    if (fresh.length && reuseIds) {
      commit(() => buildBoard({ arts: fresh, layout: restore.layout, ratio: restore.ratio }, ratioRef.current), STEPS.add);
    } else if (fresh.length) {
      commit((current) => {
        // `current` can be newer than `board`; never place something that has appeared meanwhile
        const arts = [...current.arts, ...fresh.filter((art) => !current.arts.some((other) => sameSpot(other, art)))];
        return { ...current, arts, home: reconcile(current.home, arts, current.homeRatio) };
      }, STEPS.add);
    }
    return { added: fresh.length, skipped: newArts.length - fresh.length };
  };

  // Would adding these move or resize any art that is already in the free layout?
  const changesLayout = (newArts) => {
    if (!board.arts.length) return false;
    const plan = planAdditions(board.arts, newArts);
    const fresh = newArts.filter((_, i) => !plan[i].duplicateOf).map((art, i) => ({ ...art, _id: `preview-${i}` }));
    const before = computeRects(board.home);
    const after = computeRects(reconcile(board.home, [...board.arts, ...fresh], board.homeRatio));
    return [...before].some(([id, r]) => {
      const next = after.get(id);
      return !next || ["x", "y", "w", "h"].some((side) => Math.abs(next[side] - r[side]) > 1e-6);
    });
  };

  // Empties the board. `name` is what the undo question calls what was removed.
  const removeAll = useCallback((name) => {
    commit((current) => (current.arts.length ? { ...current, arts: [], home: null } : current), { ...STEPS.clear, name });
  }, [commit]);

  // Removing an art leaves its space free; reconcile drops it from the layout.
  const removeArt = useCallback((id, name) => {
    commit((current) => {
      const arts = current.arts.filter((art) => art._id !== id);
      return { ...current, arts, home: reconcile(current.home, arts, current.homeRatio) };
    }, { ...STEPS.remove, name });   // the name is for asking about restoring it
  }, [commit]);

  // The user finished dragging or resizing an art: the layout they see becomes the saved one.
  // `change` says which art was dragged and how: { id, type: "move" | "resize" }.
  const updateLayout = useCallback((shown, change) => {
    commit((current) => ({ ...current, home: shown, homeRatio: ratioRef.current }), { ...STEPS.layout, ...change });
  }, [commit, ratioRef]);

  // Packs every art tightly again for the current window.
  const tidy = useCallback(() => {
    commit((current) => ({ ...current, home: tidyTree(current.arts, ratioRef.current), homeRatio: ratioRef.current }), STEPS.tidy);
  }, [commit, ratioRef]);

  const undo = useCallback(() => {
    setState((current) => {
      const last = current.past[current.past.length - 1];
      return last ? { board: last.board, past: current.past.slice(0, -1) } : current;
    });
  }, []);

  // The whole board as JSON text, ready to be saved as a file.
  const exportBoard = () => createBoardFile({ arts: board.arts, layout: board.home, ratio: board.homeRatio });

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
    shownCoverage,
    refitLost,
  };
}
