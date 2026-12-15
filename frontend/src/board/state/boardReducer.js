import { artPixels, isValidArt } from "../../utils/artValidation.js";
import { sameSpot } from "../../utils/artDuplicates.js";
import { DEFAULT_BOARD_RATIO, computeRects, parseTree, reconcile, tidyTree } from "../../utils/layout.js";
import { MAX_ART_SIDE, MAX_BOARD_ARTS, MAX_BOARD_PIXELS } from "../model/limits.js";

export const HISTORY = 30;   // how many steps Ctrl+Z can go back

// What each undoable change is called. `freeOnly` marks changes to the free layout alone: they stay
// invisible while another arrangement is showing, so undoing one there needs to say what happened.
export const STEPS = {
  add: { label: "Add arts" },
  remove: { label: "Delete art", restores: true },
  layout: { label: "Move / resize", freeOnly: true },
  tidy: { label: "Tidy", freeOnly: true },
  clear: { label: "Delete all", restores: true },
  replaced: { label: "Board replaced" },
};

export const createArtId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// The board is { arts, home, homeRatio }. `home` is the free layout exactly as it was last made, and
// `homeRatio` the window shape (width / height) it was made for. When the window changes shape the
// layout that is SHOWN is worked out from `home` (see useBoard); `home` itself only changes when the
// user does something (drag, resize, add, remove, tidy).
export function buildBoard({ arts, layout, ratio }, viewportRatio) {
  const homeRatio = layout ? (ratio ?? DEFAULT_BOARD_RATIO) : viewportRatio;
  const home = reconcile(parseTree(layout), arts, homeRatio);
  return { arts, home, homeRatio };
}

// How much of the board the layout fills. Rects are fractions of the board's width / height, so
// `w * h` is already the fraction of the whole board, whatever shape the board has.
export function coverage(tree) {
  let used = 0;
  for (const r of computeRects(tree).values()) used += r.w * r.h;
  return Math.min(1, used);
}

const totalPixels = (arts) => arts.reduce((total, art) => total + artPixels(art), 0);

// Adds arts that have already been named and planned. Everything is checked again against the board
// passed in, not the board the caller planned against, so a fast sequence of adds or a remote tab's
// write can never push the board past its count, pixel or side limits (R6).
export function addToBoard(board, items, { restore } = {}) {
  const current = board;
  let count = current.arts.length;
  let pixels = totalPixels(current.arts);
  const fresh = [];

  for (const art of items) {
    if (!isValidArt(art)) continue;   // defensive: callers validate too
    if (art.width > MAX_ART_SIDE || art.height > MAX_ART_SIDE) continue;
    if (count >= MAX_BOARD_ARTS || pixels + artPixels(art) > MAX_BOARD_PIXELS) continue;
    if (current.arts.some((other) => sameSpot(other, art)) || fresh.some((other) => sameSpot(other, art))) continue;
    fresh.push(art);
    count++;
    pixels += artPixels(art);
  }
  if (!fresh.length) return current;

  const arts = [...current.arts, ...fresh];
  const restoring = restore?.layout && !current.arts.length;
  const ratio = restoring ? (restore.ratio ?? current.homeRatio) : current.homeRatio;
  const home = restoring
    ? reconcile(parseTree(restore.layout), arts, ratio)
    : reconcile(current.home, arts, ratio);
  return { ...current, arts, home, homeRatio: ratio };
}

// Removing an art leaves its space free; reconcile drops it from the layout.
export function removeArtFromBoard(board, id) {
  if (!board.arts.some((art) => art._id === id)) return board;
  const arts = board.arts.filter((art) => art._id !== id);
  return { ...board, arts, home: reconcile(board.home, arts, board.homeRatio) };
}

export function clearBoard(board) {
  return board.arts.length ? { ...board, arts: [], home: null } : board;
}

// The user finished dragging or resizing: the tree they see becomes the saved one. Reconcile against
// the *current* arts, so a commit that started before another tab added an art cannot drop it.
export function applyLayoutChange(board, shown, ratio) {
  const home = reconcile(shown, board.arts, ratio);
  return { ...board, home, homeRatio: ratio };
}

export function tidyBoard(board, ratio) {
  return { ...board, home: tidyTree(board.arts, ratio), homeRatio: ratio };
}

// Whether two in-memory boards show the same document. Used to adopt another tab's board silently
// when only its revision changed (for example, a tab that has just opened and saved the same board).
export function sameBoard(a, b) {
  if (!a || !b || a.homeRatio !== b.homeRatio || a.arts.length !== b.arts.length) return false;
  const artSignature = (art) => `${art._id}\u0000${art.name}\u0000${art.tx},${art.ty},${art.px},${art.py},${art.width},${art.height}`;
  if (a.arts.some((art, i) => artSignature(art) !== artSignature(b.arts[i]))) return false;
  // Compare what the board shows, rect by rect: the same boxes in a different chain order are the
  // same board, and serialising both trees walked every node on every remote write.
  const shown = computeRects(a.home), other = computeRects(b.home);
  if (shown.size !== other.size) return false;
  for (const [id, r] of shown) {
    const s = other.get(id);
    if (!s || r.x !== s.x || r.y !== s.y || r.w !== s.w || r.h !== s.h) return false;
  }
  return true;
}
