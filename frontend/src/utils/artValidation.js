// The wplace canvas is 2048 x 2048 tiles of 1000 x 1000 pixels. Anything outside it has no tiles.
export const TILE_COUNT = 2048;
export const TILE_SIZE = 1000;
// Longest side an art may have. A bigger one would need thousands of tiles and a canvas the
// browser can't allocate, so a damaged or hostile file could freeze the page.
export const MAX_ART_SIDE = 6000;
// The most arts one board takes. A board that already has more keeps them, but can't be added to.
export const MAX_BOARD_ARTS = 100;
// The most pixels all arts of one board may add up to. Every art keeps a full-size canvas (4 bytes
// per pixel, more while its changes are tracked), so without a cap a few huge arts could use more
// memory than a phone has and the browser would kill the page.
export const MAX_BOARD_PIXELS = 40_000_000;
// Longest name or id kept; anything longer in a saved board or a backup is cut.
export const MAX_NAME_LENGTH = 100;
const MAX_ID_LENGTH = 64;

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
