import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadBoard, saveBoard } from "../services/boardStorage.js";
import { createBoardFile, parseBoardFile } from "../services/boardFile.js";
import { isValidArt } from "../utils/artValidation.js";
import { planAdditions, sameSpot } from "../utils/artDuplicates.js";
import { DEFAULT_BOARD_RATIO, parseTree, reconcile, refitTree, setBoardRatio, tidyTree } from "../utils/layout.js";

const createArtId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const HISTORY = 30;   // how many steps Ctrl+Z can go back

// The board is { arts, home, homeRatio }. `home` is the free layout exactly as it was last made, and
// `homeRatio` the window shape (width / height) it was made for. When the window changes shape the
// layout that is SHOWN is worked out from `home` (see `tree` below); `home` itself only changes when
// the user does something (drag, resize, add, remove, tidy). That is why rotating a phone or dragging
// the window edge never shrinks the arts for good: the way back is always intact.
function buildBoard({ arts, layout, ratio }, viewportRatio) {
  const homeRatio = layout ? (ratio ?? DEFAULT_BOARD_RATIO) : viewportRatio;
  setBoardRatio(homeRatio);
  const home = reconcile(parseTree(layout), arts);
  setBoardRatio(viewportRatio);
  return { arts, home, homeRatio };
}

// Owns the arts and the layout, keeps both saved, and remembers earlier states for undo.
// `viewportRatio` is the window's width / height; the board always fills the window.
export function useBoard(viewportRatio) {
  const [board, setBoard] = useState(() => buildBoard(loadBoard(), viewportRatio));
  const ratioRef = useRef(viewportRatio);
  useLayoutEffect(() => { ratioRef.current = viewportRatio; });   // event handlers read the latest window shape from here
  const history = useRef([]);
  const [undoCount, setUndoCount] = useState(0);   // how many steps Undo can go back (drives the dock button)
  // the layout that is shown: the saved one, fitted to the current window
  const tree = useMemo(() => {
    setBoardRatio(viewportRatio);
    return refitTree(board.home, board.homeRatio, viewportRatio);
  }, [board.home, board.homeRatio, viewportRatio]);

  useEffect(() => {
    saveBoard({ arts: board.arts, layout: board.home, ratio: board.homeRatio });
  }, [board]);

  // Every change goes through here so it can be undone. `change(current)` returns the next board.
  const commit = useCallback((change) => {
    setBoard((current) => {
      const next = change(current);
      if (next === current) return current;
      history.current = [...history.current.slice(-(HISTORY - 1)), current];
      setUndoCount(history.current.length);
      return next;
    });
  }, []);

  // Runs `fn` with the layout maths set to the shape the saved layout was made for.
  const atHome = (board_, fn) => {
    setBoardRatio(board_.homeRatio);
    try { return fn(); } finally { setBoardRatio(ratioRef.current); }
  };

  // Adds several arts at once. Arts that repeat one already on the board (or an earlier one in the
  // list) are skipped; arts that only share a name get a number added. Returns { added, skipped }.
  // Throws, adding nothing, if an art can't be placed.
  const addArts = (newArts) => {
    if (!newArts.every((art) => isValidArt({ ...art, _id: "new" }))) throw new Error("An art can't be placed on the canvas.");
    const plan = planAdditions(board.arts, newArts);
    const fresh = newArts
      .map((art, i) => (plan[i].duplicateOf ? null : { ...art, name: plan[i].finalName, _id: createArtId() }))
      .filter(Boolean);
    if (fresh.length) {
      commit((current) => {
        // `current` can be newer than `board`; never place something that has appeared meanwhile
        const arts = [...current.arts, ...fresh.filter((art) => !current.arts.some((other) => sameSpot(other, art)))];
        return { ...current, arts, home: atHome(current, () => reconcile(current.home, arts)) };
      });
    }
    return { added: fresh.length, skipped: newArts.length - fresh.length };
  };

  // Removing an art leaves its space free; reconcile drops it from the layout.
  const removeArt = useCallback((id) => {
    commit((current) => {
      const arts = current.arts.filter((art) => art._id !== id);
      return { ...current, arts, home: atHome(current, () => reconcile(current.home, arts)) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  // The user finished dragging or resizing an art: the layout they see becomes the saved one.
  const updateLayout = useCallback((shown) => {
    commit((current) => ({ ...current, home: shown, homeRatio: ratioRef.current }));
  }, [commit]);

  // Packs every art tightly again for the current window.
  const tidy = useCallback(() => {
    commit((current) => {
      setBoardRatio(ratioRef.current);
      return { ...current, home: tidyTree(current.arts), homeRatio: ratioRef.current };
    });
  }, [commit]);

  const undo = useCallback(() => {
    const previous = history.current.pop();
    setUndoCount(history.current.length);
    if (!previous) return false;
    setBoard(previous);
    return true;
  }, []);

  // The whole board as JSON text, ready to be saved as a file.
  const exportBoard = () => createBoardFile({ arts: board.arts, layout: board.home, ratio: board.homeRatio });

  // Replaces everything on the board with an exported file. Throws, and changes nothing, if the file can't be used.
  const importBoard = (text) => {
    const next = buildBoard(parseBoardFile(text), viewportRatio);
    commit(() => next);
  };

  return { arts: board.arts, tree, addArts, removeArt, updateLayout, tidy, undo, canUndo: undoCount > 0, exportBoard, importBoard };
}
