// Pure coordinate validators for the tile-proxy Worker (no deps, Node-testable).
// The canvas is TILE_COUNT x TILE_COUNT tiles of TILE_SIZE px — the same numbers as
// frontend/src/board/model/limits.js, redeclared here because the Worker bundles
// standalone; tests/stats.mjs pins these literals against limits.js + tileService.

export const TILE_COUNT = 2048;
export const TILE_SIZE = 1000;
export const WORLD_PX = TILE_COUNT * TILE_SIZE;
export const MAX_ART_SIDE = 2048;
export const MAX_TILE_SPAN = 9;

const isInt = (v) => Number.isSafeInteger(v);

// Parses one URL path segment as a non-negative safe integer, or null.
export function parseUint(segment) {
  if (typeof segment !== "string" || !/^\d+$/.test(segment)) return null;
  const value = Number(segment);
  return isInt(value) ? value : null;
}

// Validates a stats rect in global canvas pixels. Returns the normalized rect
// plus its row-major tile list, or null when anything is out of range.
export function validateArtRect(originX, originY, width, height) {
  if (![originX, originY, width, height].every(isInt)) return null;
  if (width < 1 || height < 1 || width > MAX_ART_SIDE || height > MAX_ART_SIDE) return null;
  if (originX < 0 || originY < 0) return null;
  if (originX + width > WORLD_PX || originY + height > WORLD_PX) return null;
  const tiles = tileCoordsForRect(originX, originY, width, height);
  if (tiles.length > MAX_TILE_SPAN) return null;
  return { originX, originY, width, height, tiles };
}

// Row-major tile coordinates intersecting the rect (same order the bundle uses).
export function tileCoordsForRect(originX, originY, width, height) {
  const tx0 = Math.floor(originX / TILE_SIZE);
  const ty0 = Math.floor(originY / TILE_SIZE);
  const tx1 = Math.floor((originX + width - 1) / TILE_SIZE);
  const ty1 = Math.floor((originY + height - 1) / TILE_SIZE);
  const tiles = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) tiles.push({ tx, ty });
  }
  return tiles;
}

export function validateTileCoord(tx, ty) {
  if (!isInt(tx) || !isInt(ty)) return false;
  return tx >= 0 && ty >= 0 && tx < TILE_COUNT && ty < TILE_COUNT;
}
