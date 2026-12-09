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

// 2. Load a tile image once per refresh, share it between arts. Resolves to null on failure.
// Only the newest version of each tile is kept, so memory doesn't grow over time.
const tileCache = new Map();

export function loadTile(tx, ty, version = "") {
  const key = `${tx}/${ty}`;
  const cached = tileCache.get(key);
  if (cached && cached.version === version) return cached.promise;

  const promise = new Promise((resolve) => {
    const img = new Image();   // no crossOrigin: that's what lets it load
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = TILE_URL(tx, ty) + (version ? `?t=${version}` : "");
  });
  tileCache.set(key, { version, promise });
  return promise;
}

// 3. Load every needed tile, then draw them all in one pass.
// Resolves to true when every tile loaded, false when some failed (those parts keep what was there).
export async function drawArt(canvas, art, version = "") {
  const jobs = planTiles(art);
  const images = await Promise.all(jobs.map((j) => loadTile(j.tx, j.ty, version)));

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

  return images.every(Boolean);
}