import { waitForTurn } from "./workQueue.js";
import { MAX_ART_SIDE } from "../board/model/limits.js";
import { TILE_SIZE, tileService } from "../services/tileService.js";

// 1. Pure math: which slice of which tile goes where.
// art = { tx, ty, px, py, width, height }  (top-left tile + pixel offset, and size)
// No DOM here, so the tiling can be tested in Node.
export function planTiles(art) {
  const x0 = art.tx * TILE_SIZE + art.px;   // global top-left pixel
  const y0 = art.ty * TILE_SIZE + art.py;
  const x1 = x0 + art.width;                // exclusive right/bottom edges
  const y1 = y0 + art.height;

  const jobs = [];
  for (let ty = Math.floor(y0 / TILE_SIZE); ty <= Math.floor((y1 - 1) / TILE_SIZE); ty++) {
    for (let tx = Math.floor(x0 / TILE_SIZE); tx <= Math.floor((x1 - 1) / TILE_SIZE); tx++) {
      const startX = Math.max(x0, tx * TILE_SIZE);
      const endX   = Math.min(x1, (tx + 1) * TILE_SIZE);
      const startY = Math.max(y0, ty * TILE_SIZE);
      const endY   = Math.min(y1, (ty + 1) * TILE_SIZE);

      jobs.push({
        tx, ty,
        srcX: startX - tx * TILE_SIZE,   // where to cut from inside the tile
        srcY: startY - ty * TILE_SIZE,
        w: endX - startX,
        h: endY - startY,
        destX: startX - x0,              // where to paste on the art canvas
        destY: startY - y0,
      });
    }
  }
  return jobs;
}

// The last line of defence for a canvas's memory: the document validation already caps an art at
// MAX_ART_SIDE per side, but a canvas is the one allocation the page cannot refuse, so an art that
// somehow got bigger is not drawn at all and the caller is told.
export const tooBigToDraw = (art) =>
  !(art.width > 0 && art.height > 0) || art.width > MAX_ART_SIDE || art.height > MAX_ART_SIDE;

// 2. Load every needed tile (through the shared tile service, which dedupes, orders and throttles
// them), then draw them all in one pass.
// Resolves to { complete, loaded, missing }: `complete` is false when some tiles failed (those parts
// keep what was there), and `loaded` / `missing` list the areas of the art that did / did not get a
// tile this time. With `queued`, painting waits for its turn in the work queue, so many arts never
// paint in one frame. `priority` is the tile service's: 0 on screen, 1 near, 2 far.
export async function drawArt(canvas, art, version = "", queued = false, priority = 0) {
  if (tooBigToDraw(art)) {
    return { complete: false, loaded: [], missing: [], refused: true };
  }
  const jobs = planTiles(art);
  const images = await Promise.all(jobs.map((j) => tileService.tile(j.tx, j.ty, version, priority)));
  if (queued) await waitForTurn();

  // setting the size wipes the canvas, so only do it when it really changes
  if (canvas.width !== art.width || canvas.height !== art.height) {
    canvas.width = art.width;
    canvas.height = art.height;
  }
  const ctx = canvas.getContext("2d");

  jobs.forEach((j, i) => {
    const img = images[i];
    if (!img) return;          // empty or failed tile: keep whatever was there before
    ctx.clearRect(j.destX, j.destY, j.w, j.h);
    ctx.drawImage(img, j.srcX, j.srcY, j.w, j.h, j.destX, j.destY, j.w, j.h);
  });

  const area = (j) => ({ x: j.destX, y: j.destY, w: j.w, h: j.h });
  const loaded = jobs.filter((_, i) => images[i]).map(area);
  const missing = jobs.filter((_, i) => !images[i]).map(area);
  return { complete: !missing.length, loaded, missing };
}

// A small picture of an art for a list. The tiles are scaled straight onto a small canvas: a
// full-size canvas for every row would use gigabytes with a long list of big arts.
const THUMB_SIDE = 88;
export async function drawThumb(canvas, art) {
  const jobs = planTiles(art);
  const images = await Promise.all(jobs.map((j) => tileService.tile(j.tx, j.ty, "", 1)));
  await waitForTurn();

  const k = Math.min(1, THUMB_SIDE / Math.max(art.width, art.height));
  canvas.width = Math.max(1, Math.round(art.width * k));
  canvas.height = Math.max(1, Math.round(art.height * k));
  const ctx = canvas.getContext("2d");
  jobs.forEach((j, i) => {
    if (images[i]) ctx.drawImage(images[i], j.srcX, j.srcY, j.w, j.h, j.destX * k, j.destY * k, j.w * k, j.h * k);
  });
}
