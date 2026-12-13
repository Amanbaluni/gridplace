// The wplace canvas is 2048 x 2048 tiles of 1000 x 1000 pixels. Anything outside it has no tiles.
export const TILE_COUNT = 2048;
export const TILE_SIZE = 1000;
// Longest side an art may have. A bigger one would need thousands of tiles and a canvas the
// browser can't allocate, so a damaged or hostile file could freeze the page.
export const MAX_ART_SIDE = 6000;
// The most arts one board takes. A board that already has more keeps them, but can't be added to.
export const MAX_BOARD_ARTS = 100;

const ART_NUMBER_FIELDS = ["tx", "ty", "px", "py", "width", "height"];

// True when `art` is a usable { _id, name, tx, ty, px, py, width, height } that lies entirely
// on the wplace canvas. Used for saved boards and imported files, which could be damaged.
export function isValidArt(art) {
  if (art === null || typeof art !== "object") return false;
  if (typeof art._id !== "string" || typeof art.name !== "string") return false;
  if (!ART_NUMBER_FIELDS.every((field) => Number.isFinite(art[field]))) return false;
  const { tx, ty, px, py, width, height } = art;
  if (!(width > 0 && height > 0 && width <= MAX_ART_SIDE && height <= MAX_ART_SIDE)) return false;
  if (px < 0 || py < 0 || px >= TILE_SIZE || py >= TILE_SIZE) return false;
  const left = tx * TILE_SIZE + px;
  const top = ty * TILE_SIZE + py;
  return left >= 0 && top >= 0 && left + width <= TILE_COUNT * TILE_SIZE && top + height <= TILE_COUNT * TILE_SIZE;
}
