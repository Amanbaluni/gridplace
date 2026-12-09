import { isValidArt } from "../utils/artValidation.js";

const STORAGE_KEY = "gridplace-board";

const emptyBoard = () => ({ arts: [], layout: null, ratio: null });

// Reads the saved board from sessionStorage. Falls back to an empty board if nothing valid is saved.
// `ratio` is the board shape (width / height) the saved layout was made for, or null if unknown.
export function loadBoard() {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY));
    if (!saved || typeof saved !== "object") return emptyBoard();
    // keep only usable arts, so one damaged entry can't break the whole board
    const ids = new Set();
    const arts = (Array.isArray(saved.arts) ? saved.arts : []).filter((art) => {
      if (!isValidArt(art) || ids.has(art._id)) return false;
      ids.add(art._id);
      return true;
    });
    return {
      arts,
      layout: saved.layout ?? null,
      ratio: Number.isFinite(saved.ratio) && saved.ratio > 0 ? saved.ratio : null,
    };
  } catch (error) {
    console.error("Could not read the saved board:", error);
    return emptyBoard();
  }
}

// Saves arts, layout and board shape together. Best effort: the screen already shows the new state.
export function saveBoard({ arts, layout, ratio }) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ arts, layout, ratio }));
  } catch (error) {
    console.error("Could not save the board:", error);
  }
}