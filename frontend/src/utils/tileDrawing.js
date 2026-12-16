import { waitForTurn } from "./workQueue.js";
import { MAX_ART_SIDE } from "../board/model/limits.js";
import { TILE_SIZE, tileKey, tileService } from "../services/tileService.js";

// How long one tile may take before the draw gives up on it. The loader has its own deadline; this one
// also covers a service whose screenshot loader never settles.
const TILE_DEADLINE_MS = 20_000;

// `Promise.race` with a timer that is cleared again, so a fast tile leaves no timer behind.
function withDeadline(promise, ms) {
  let timer = 0;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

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

// A loaded image only covers a slice when it really has those pixels. A tile that loaded with fewer
// pixels than the slice asks for would paint a transparent hole and still count as loaded, so it is
// treated as missing and retried instead.
export const covers = (img, job) => !!img
  && (img.naturalWidth || img.width || 0) >= job.srcX + job.w
  && (img.naturalHeight || img.height || 0) >= job.srcY + job.h;

// 2. Load every needed tile (through the shared tile service, which dedupes, orders and throttles
// them), then draw them all in one pass.
// Resolves to { complete, loaded, missing }: `complete` is false when some tiles failed (those parts
// keep what was there), and `loaded` / `missing` list the areas of the art that did / did not get a
// tile this time. With `queued`, painting waits for its turn in the work queue, so many arts never
// paint in one frame. `priority` is the tile service's: 0 on screen, 1 near, 2 far.
// `isCurrent()` is checked once the tiles are in hand: a draw whose version has been superseded must
// not clear the canvas and paint old pixels over new ones (it resolves with `cancelled: true`).
export async function drawArt(canvas, art, version = "", queued = false, priority = 0, isCurrent = null) {
  if (tooBigToDraw(art)) {
    return { complete: false, loaded: [], missing: [], refused: true };
  }
  const jobs = planTiles(art);
  const keys = jobs.map((j) => tileKey(j.tx, j.ty, version));
  // Pinned for the whole draw: the next slice of the same art must not evict the slice before it.
  keys.forEach((key) => tileService.hold(key));
  try {
    const images = await Promise.all(jobs.map((j) =>
      withDeadline(tileService.tile(j.tx, j.ty, version, priority), TILE_DEADLINE_MS)));
    if (queued) await waitForTurn();
    if (isCurrent && !isCurrent()) {
      return { complete: false, loaded: [], missing: [], cancelled: true };
    }

    // A short image (a tile that loaded with fewer pixels than the slice asks for) is missing, not
    // loaded: `covers` is the one rule, used for the paint and for the report.
    const usable = (img, j) => covers(img, j);

    // setting the size wipes the canvas, so only do it when it really changes
    if (canvas.width !== art.width || canvas.height !== art.height) {
      canvas.width = art.width;
      canvas.height = art.height;
    }
    const ctx = canvas.getContext("2d");

    jobs.forEach((j, i) => {
      if (!usable(images[i], j)) return;   // empty or failed tile: keep whatever was there before
      ctx.clearRect(j.destX, j.destY, j.w, j.h);
      ctx.drawImage(images[i], j.srcX, j.srcY, j.w, j.h, j.destX, j.destY, j.w, j.h);
    });

    const area = (j) => ({ x: j.destX, y: j.destY, w: j.w, h: j.h });
    const loaded = jobs.filter((j, i) => usable(images[i], j)).map(area);
    const missing = jobs.filter((j, i) => !usable(images[i], j)).map(area);
    return { complete: !missing.length, loaded, missing };
  } finally {
    keys.forEach((key) => tileService.release(key));
  }
}

// A small picture of an art for a list. The tiles are scaled straight onto a small canvas: a
// full-size canvas for every row would use gigabytes with a long list of big arts.
const THUMB_SIDE = 88;
export async function drawThumb(canvas, art, version = "") {
  const jobs = planTiles(art);
  const keys = jobs.map((j) => tileKey(j.tx, j.ty, version));
  keys.forEach((key) => tileService.hold(key));
  try {
    const images = await Promise.all(jobs.map((j) =>
      withDeadline(tileService.tile(j.tx, j.ty, version, 1), TILE_DEADLINE_MS)));
    await waitForTurn();

    const k = Math.min(1, THUMB_SIDE / Math.max(art.width, art.height));
    canvas.width = Math.max(1, Math.round(art.width * k));
    canvas.height = Math.max(1, Math.round(art.height * k));
    const ctx = canvas.getContext("2d");
    jobs.forEach((j, i) => {
      // Same rule as drawArt: a short tile is missing, not a partial picture to stretch in.
      if (covers(images[i], j)) ctx.drawImage(images[i], j.srcX, j.srcY, j.w, j.h, j.destX * k, j.destY * k, j.w * k, j.h * k);
    });
  } finally {
    keys.forEach((key) => tileService.release(key));
  }
}
