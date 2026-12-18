import { isValidArt, truncateByCodePoints } from "../../utils/artValidation.js";
import { MAX_ART_SIDE, MAX_NAME_LENGTH, TILE_COUNT, TILE_SIZE } from "./limits.js";

const WORLD_PX = TILE_COUNT * TILE_SIZE;
const MAX_LAT = 85.0511;   // the Web Mercator map ends here

// lat/lng -> global pixel position on the wplace canvas
export function latLngToPixel(lat, lng) {
  const x = ((lng + 180) / 360) * WORLD_PX;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * WORLD_PX;
  return { x, y };
}

// global pixel -> lat/lng (inverse of latLngToPixel; for wplace.live links)
export function pixelToLatLng(x, y) {
  const lng = (x / WORLD_PX) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD_PX))) * 180) / Math.PI;
  return { lat, lng };
}

// The art's centre as lat/lng, for "view on wplace" links.
export function artCenterLatLng(art) {
  const cx = art.tx * TILE_SIZE + art.px + art.width / 2;
  const cy = art.ty * TILE_SIZE + art.py + art.height / 2;
  return pixelToLatLng(cx, cy);
}

// global pixel -> tile number + offset inside that tile
function splitPixel(globalX, globalY) {
  return {
    tx: Math.floor(globalX / TILE_SIZE),
    ty: Math.floor(globalY / TILE_SIZE),
    px: globalX % TILE_SIZE,
    py: globalY % TILE_SIZE,
  };
}

// Takes the parsed .wplace JSON and returns where the art sits on the canvas:
// { name, tx, ty, px, py, width, height }
// Throws a message the upload list can show when the art is off the canvas or too large, so nothing
// that can't be saved is ever listed as "fits".
export function locateArt(wplace) {
  const { north, west, south, east } = wplace?.bounds ?? {};
  const inRange = (v, limit) => Number.isFinite(v) && Math.abs(v) <= limit;
  if (!inRange(north, MAX_LAT) || !inRange(south, MAX_LAT) || !inRange(west, 180) || !inRange(east, 180)) {
    throw new Error("This file has missing or invalid bounds.");
  }

  const topLeft = latLngToPixel(north, west);
  const left = Math.round(topLeft.x);
  const top = Math.round(topLeft.y);

  // size comes from the bounds (the area covered on the canvas), not from the image,
  // which can have a different resolution
  const bottomRight = latLngToPixel(south, east);
  const width = Math.round(bottomRight.x) - left;
  const height = Math.round(bottomRight.y) - top;
  if (!(width > 0 && height > 0)) throw new Error("This file has missing or invalid bounds.");
  if (width > MAX_ART_SIDE || height > MAX_ART_SIDE) {
    throw new Error(`This art is too large (${width} x ${height}px). The limit is ${MAX_ART_SIDE}px per side.`);
  }

  const name = typeof wplace.name === "string" ? truncateByCodePoints(wplace.name.trim(), MAX_NAME_LENGTH) : "";
  const art = { name, ...splitPixel(left, top), width, height };
  // The rounded bounds can land just off the canvas; check the finished art with the same rules the
  // board uses at save time instead of discovering the problem later.
  if (!isValidArt({ ...art, _id: "located" })) {
    throw new Error("This art is outside the wplace canvas.");
  }
  return art;
}
