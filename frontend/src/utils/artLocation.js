import { MAX_ART_SIDE, TILE_COUNT, TILE_SIZE } from "./artValidation.js";

const WORLD_PX = TILE_COUNT * TILE_SIZE;
const MAX_LAT = 85.0511;   // the Web Mercator map ends here

// lat/lng -> global pixel position on the wplace canvas
function latLngToPixel(lat, lng) {
  const x = ((lng + 180) / 360) * WORLD_PX;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * WORLD_PX;
  return { x, y };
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
export function locateArt(wplace) {
  const { north, west, south, east } = wplace.bounds ?? {};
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

  const name = typeof wplace.name === "string" ? wplace.name.trim().slice(0, 100) : "";
  return { name, ...splitPixel(left, top), width, height };
}
