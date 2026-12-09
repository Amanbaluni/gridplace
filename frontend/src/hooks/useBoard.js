import { useCallback, useEffect, useState } from "react";
import { loadBoard, saveBoard } from "../services/boardStorage.js";
import { createBoardFile, parseBoardFile } from "../services/boardFile.js";
import { isValidArt } from "../utils/artValidation.js";
import { DEFAULT_BOARD_RATIO, parseTree, reconcile, refitTree, setBoardRatio } from "../utils/layout.js";

const createArtId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Builds board state from saved data (storage or an imported file). The layout is fitted to the
// current window and reconciled with the arts, so everything agrees even if the data was damaged.
function buildBoard({ arts, layout, ratio }, viewportRatio) {
  setBoardRatio(viewportRatio);
  const tree = refitTree(parseTree(layout), ratio ?? DEFAULT_BOARD_RATIO, viewportRatio);
  return { arts, tree: reconcile(tree, arts), ratio: viewportRatio };
}

// Owns the arts and the board layout (the "tree"), and keeps both saved in sessionStorage.
// `viewportRatio` is the window's width / height; the board always fills the window.
export function useBoard(viewportRatio) {
  const [board, setBoard] = useState(() => buildBoard(loadBoard(), viewportRatio));

  // The window changed shape: rescale the layout to the new board shape. This is done while
  // rendering (React re-renders at once, before anything is drawn), so the tiles never get one
  // frame with the new shape and the old layout.
  if (board.ratio !== viewportRatio) {
    setBoardRatio(viewportRatio);
    setBoard({ ...board, tree: refitTree(board.tree, board.ratio, viewportRatio), ratio: viewportRatio });
  }

  useEffect(() => {
    saveBoard({ arts: board.arts, layout: board.tree, ratio: board.ratio });
  }, [board]);

  // Throws if an art with the same name is already on the board (the upload form shows the message).
  const addArt = (newArt) => {
    if (!isValidArt({ ...newArt, _id: "new" })) throw new Error("This art can't be placed on the canvas.");
    if (board.arts.some((art) => art.name.toLowerCase() === newArt.name.toLowerCase())) {
      throw new Error(`An art named "${newArt.name}" is already on the board.`);
    }
    const art = { ...newArt, _id: createArtId() };
    setBoard((current) => {
      const arts = [...current.arts, art];
      return { ...current, arts, tree: reconcile(current.tree, arts) };
    });
  };

  // Removing an art leaves its space free; reconcile drops it from the layout.
  const removeArt = useCallback((id) => {
    setBoard((current) => {
      const arts = current.arts.filter((art) => art._id !== id);
      return { ...current, arts, tree: reconcile(current.tree, arts) };
    });
  }, []);

  // Called when the user finishes dragging or resizing an art.
  const updateLayout = useCallback((tree) => {
    setBoard((current) => ({ ...current, tree }));
  }, []);

  // The whole board as JSON text, ready to be saved as a file.
  const exportBoard = () => createBoardFile({ arts: board.arts, layout: board.tree, ratio: board.ratio });

  // Replaces everything on the board with an exported file. Throws, and changes nothing,
  // if the file can't be used.
  const importBoard = (text) => {
    setBoard(buildBoard(parseBoardFile(text), viewportRatio));
  };

  return { arts: board.arts, tree: board.tree, addArt, removeArt, updateLayout, exportBoard, importBoard };
}