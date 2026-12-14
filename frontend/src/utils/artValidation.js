import {
  MAX_ART_SIDE,
  MAX_BOARD_ARTS,
  MAX_BOARD_PIXELS,
  MAX_ID_LENGTH,
  MAX_NAME_LENGTH,
  TILE_COUNT,
  TILE_SIZE,
} from "../board/model/limits.js";

// Re-exported for the modules that have always imported the limits from here. New code should
// import them from `board/model/limits.js` directly; that file is the single source of truth.
export { MAX_ART_SIDE, MAX_BOARD_ARTS, MAX_BOARD_PIXELS, MAX_NAME_LENGTH, TILE_COUNT, TILE_SIZE };

const ART_NUMBER_FIELDS = ["tx", "ty", "px", "py", "width", "height"];

export const artPixels = (art) => art.width * art.height;

// True when `art` is a usable { _id, name, tx, ty, px, py, width, height } that lies entirely
// on the wplace canvas. Used for saved boards and imported files, which could be damaged.
export function isValidArt(art) {
  if (art === null || typeof art !== "object") return false;
  if (typeof art._id !== "string" || !art._id || art._id.length > MAX_ID_LENGTH || typeof art.name !== "string") return false;
  if (!ART_NUMBER_FIELDS.every((field) => Number.isInteger(art[field]))) return false;   // whole pixels and tiles only
  const { tx, ty, px, py, width, height } = art;
  if (!(width > 0 && height > 0 && width <= MAX_ART_SIDE && height <= MAX_ART_SIDE)) return false;
  if (px < 0 || py < 0 || px >= TILE_SIZE || py >= TILE_SIZE) return false;
  const left = tx * TILE_SIZE + px;
  const top = ty * TILE_SIZE + py;
  return left >= 0 && top >= 0 && left + width <= TILE_COUNT * TILE_SIZE && top + height <= TILE_COUNT * TILE_SIZE;
}

// A valid art reduced to exactly its known fields (stored data can carry anything) with the name cut
// to a sensible length, or null when the art can't be used.
export function sanitizeArt(art) {
  if (!isValidArt(art)) return null;
  const { _id, name, tx, ty, px, py, width, height } = art;
  return { _id, name: name.slice(0, MAX_NAME_LENGTH), tx, ty, px, py, width, height };
}

// Which of `items` (new arts, in order) still fit on a board that already holds `existing`, within
// both the art-count and the pixel limit. An item that doesn't fit is skipped, and the next smaller
// one may still be taken. Returns { fits, overflow } as two lists of indexes into `items`.
export function splitByRoom(existing, items) {
  let count = existing.length;
  let pixels = existing.reduce((total, art) => total + artPixels(art), 0);
  const fits = [], overflow = [];
  items.forEach((item, i) => {
    if (count < MAX_BOARD_ARTS && pixels + artPixels(item) <= MAX_BOARD_PIXELS) {
      count++;
      pixels += artPixels(item);
      fits.push(i);
    } else {
      overflow.push(i);
    }
  });
  return { fits, overflow };
}
