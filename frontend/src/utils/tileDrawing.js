import { waitForTurn } from "./workQueue.js";

const TILE_SIZE = 1000;
const TILE_URL = (tx, ty) =>
  `https://backend.wplace.live/files/s0/tiles/${tx}/${ty}.png`;

// 1. Pure math: which slice of which tile goes where.
// art = { tx, ty, px, py, width, height }  (top-left tile + pixel offset, and size)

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

// 2. Load a tile image once per refresh and share it between arts. Resolves to null on failure.
// A tile is only kept for a few seconds, just long enough for every art on it to be painted: a full
// 1000 x 1000 picture per tile, kept for every art on the board, would add up to hundreds of MB.
// (If another art needs it later, the browser's own HTTP cache answers.) A failed tile is forgotten
// at once so the next try asks again.
const TILE_KEEP_MS = 20 * 1000;
const tileCache = new Map();

export function loadTile(tx, ty, version = "") {
  const key = `${tx}/${ty}`;
  const cached = tileCache.get(key);
  if (cached && cached.version === version) return cached.promise;

  const entry = { version, promise: null };
  entry.promise = new Promise((resolve) => {
    const img = new Image();   // no crossOrigin: that's what lets it load
    img.onload = () => {
      resolve(img);
      setTimeout(() => { if (tileCache.get(key) === entry) tileCache.delete(key); }, TILE_KEEP_MS);
    };
    img.onerror = () => {
      resolve(null);
      if (tileCache.get(key) === entry) tileCache.delete(key);
    };
    img.src = TILE_URL(tx, ty) + (version ? `?t=${version}` : "");
  });
  tileCache.set(key, entry);
  return entry.promise;
}

// 3. Load every needed tile, then draw them all in one pass.
// Resolves to { complete, loaded }: `complete` is false when some tiles failed (those parts keep what
// was there), and `loaded` / `missing` list the areas of the art that did / did not get a tile this time.
// With `queued`, painting waits for its turn in the work queue, so many arts never paint in one frame.
export async function drawArt(canvas, art, version = "", queued = false) {
  const jobs = planTiles(art);
  const images = await Promise.all(jobs.map((j) => loadTile(j.tx, j.ty, version)));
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
  const images = await Promise.all(jobs.map((j) => loadTile(j.tx, j.ty)));
  await waitForTurn();

  const k = Math.min(1, THUMB_SIDE / Math.max(art.width, art.height));
  canvas.width = Math.max(1, Math.round(art.width * k));
  canvas.height = Math.max(1, Math.round(art.height * k));
  const ctx = canvas.getContext("2d");
  jobs.forEach((j, i) => {
    if (images[i]) ctx.drawImage(images[i], j.srcX, j.srcY, j.w, j.h, j.destX * k, j.destY * k, j.w * k, j.h * k);
  });
}