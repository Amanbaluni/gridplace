// The three automatic arrangements: grid, sorted and collage.
// (The fourth, "free", is the hand-made layout kept beside this file in trees.js / packing.js.)
//
// Every function takes plain items { id, a, s } (a = width / height of the art, s = its size in
// pixels) and the board shape, and returns Map(id -> { x, y, w, h }) in fractions of the board,
// exactly like computeRects. The box of every art has the art's own shape, so nothing is stretched
// and nothing is cropped. All of this is pure maths: no DOM, so it can be tested in node.

import { EPS, carve, clamp } from "../../../utils/geometry.js";
import { Space } from "./spatialIndex.js";
import { H, saneRatio } from "./trees.js";

// every arrangement the board knows, in the order the tray cycles through them
export const MODE_IDS = ["grid", "sorted", "collage", "free"];

// ---------- helpers ----------
// Everything is worked out in units where the board is W wide and 1 high, then converted.
function toFractions(boxes, W) {
  const out = new Map();
  for (const [id, b] of boxes) out.set(id, { x: b.x / W, y: b.y, w: b.w / W, h: b.h });
  return out;
}

// small, fast, seedable random numbers: the same seed always gives the same collage
function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 1. grid ----------
// Equal cells in rows and columns; the number of columns that lets the arts be biggest wins.
// Every art is centred in its cell and a short last row is centred too, so it stays symmetrical.
function gridLayout(items, W) {
  const n = items.length;
  const out = new Map();
  if (!n) return out;
  const M = 0.035, G = 0.014;

  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cw = (W - 2 * M - (cols - 1) * G) / cols;
    const ch = (H - 2 * M - (rows - 1) * G) / rows;
    if (cw <= 0 || ch <= 0) continue;
    let score = 0;
    for (const it of items) {
      const w = Math.min(cw, ch * it.a);
      score += w * (w / it.a);
    }
    if (!best || score > best.score + EPS) best = { cols, rows, cw, ch, score };
  }

  // A board narrower than its own margins has no grid that fits; nothing is better than a throw
  // during render.
  if (!best) return out;

  const { cols, rows, cw, ch } = best;
  items.forEach((it, i) => {
    const row = Math.floor(i / cols), col = i % cols;
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const x0 = M + ((cols - inRow) * (cw + G)) / 2;     // centres a short last row
    const w = Math.min(cw, ch * it.a), h = w / it.a;
    out.set(it.id, {
      x: x0 + col * (cw + G) + (cw - w) / 2,
      y: M + row * (ch + G) + (ch - h) / 2,
      w, h,
    });
  });
  return toFractions(out, W);
}

// ---------- 2. sorted: a gallery ----------
// Arts in the order you choose (A-Z, newest first, or biggest first), flowing left to right in
// even rows like a photo library: every art in a row has the same height and each row runs the
// full width, so there is no ragged edge and no wasted space. Nothing is cropped or stretched.
// The row height is the biggest one that still lets every row fit on the board.
export const SORT_KEYS = ["name", "newest", "size"];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const COMPARE = {
  name: (p, q) => collator.compare(p.name, q.name) || p.idx - q.idx,
  newest: (p, q) => q.idx - p.idx,                       // arts are added to the end of the list
  size: (p, q) => q.s - p.s || p.idx - q.idx,
};

function sortedLayout(items, W, key = "name") {
  const n = items.length;
  if (!n) return new Map();
  const G = 0.014, SIDE = 0.035, TOP = 0.085, BOTTOM = 0.035;   // TOP leaves room for the sort chip
  const availW = W - 2 * SIDE, availH = H - TOP - BOTTOM;
  const list = [...items].sort(COMPARE[key] ?? COMPARE.name);

  // Lays the arts out with a target row height; every row is then scaled to span the full width.
  const flow = (target) => {
    const rows = [];
    let row = null;
    for (const it of list) {
      const w = it.a * target;
      if (!row || row.w + G + w > availW) {
        row = { items: [], w: -G };
        rows.push(row);
      }
      row.items.push(it);
      row.w += G + w;
    }
    rows.forEach((r, i) => {
      const gaps = (r.items.length - 1) * G;
      const sum = r.items.reduce((total, it) => total + it.a, 0);
      const fit = Math.min((availW - gaps) / sum, availH);   // the height at which this row spans the width (few arts: capped to the board)
      // a short last row isn't stretched wider than its neighbours, it stays centred instead
      r.h = i === rows.length - 1 && rows.length > 1 ? Math.min(fit, rows[i - 1].h) : fit;
      r.width = sum * r.h + gaps;
    });
    return { rows, height: rows.reduce((total, r) => total + r.h, 0) + (rows.length - 1) * G };
  };

  let lo = 0, hi = availH * 2, best = flow(1e-3);
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const f = flow(mid);
    if (f.height <= availH) { lo = mid; best = f; } else hi = mid;
  }

  const out = new Map();
  let y = TOP + (availH - best.height) / 2;
  for (const row of best.rows) {
    let x = (W - row.width) / 2;
    for (const it of row.items) {
      out.set(it.id, { x, y, w: it.a * row.h, h: row.h });
      x += it.a * row.h + G;
    }
    y += row.h + G;
  }
  return toFractions(out, W);
}

// ---------- 3. collage ----------
// Random sizes and random order, but every art is dropped into the free space nearest the centre
// of the board, so they gather in a clump. Then the clump is squeezed towards the middle to
// close the gaps, the arts grow into any gap that is left, and the whole clump is scaled up to
// fill the board. A different seed gives a different collage; the same seed always gives the same.

// Tries to place every item with total size `k`; null if they don't all fit.
function tryPack(items, k, W, jitter) {
  const cx = W / 2, cy = H / 2;
  let free = [{ x: 0, y: 0, w: W, h: H }];
  const placed = new Map();
  for (const it of items) {
    const w = Math.sqrt(k * it.m * it.a), h = Math.sqrt((k * it.m) / it.a);
    const jit = jitter(it);              // the same for every candidate, so it is not recomputed per spot
    let best = null, bestScore = Infinity;
    for (const f of free) {
      if (w > f.w + EPS || h > f.h + EPS) continue;
      // the corners of the free space, and the spot closest to the centre inside it
      const x0 = f.x, x1 = f.x + f.w - w, x2 = clamp(cx - w / 2, f.x, f.x + f.w - w);
      const y0 = f.y, y1 = f.y + f.h - h, y2 = clamp(cy - h / 2, f.y, f.y + f.h - h);
      for (let i = 0; i < 3; i++) {
        const x = i === 0 ? x0 : i === 1 ? x1 : x2;
        for (let j = 0; j < 3; j++) {
          const y = j === 0 ? y0 : j === 1 ? y1 : y2;
          const score = Math.hypot(x + w / 2 - cx, y + h / 2 - cy) + jit;
          if (score < bestScore) { bestScore = score; best = { x, y, w, h }; }
        }
      }
    }
    if (!best) return null;
    placed.set(it.id, best);
    free = carve(free, best);
  }
  return placed;
}

// Slides every box towards the centre until it touches something. Inner boxes go first.
function gravity(boxes, W, passes) {
  const cx = W / 2, cy = 0.5;
  const list = [...boxes.values()];
  const order = [...list].sort(
    (p, q) => Math.hypot(p.x + p.w / 2 - cx, p.y + p.h / 2 - cy) - Math.hypot(q.x + q.w / 2 - cx, q.y + q.h / 2 - cy),
  );
  for (let pass = 0; pass < passes; pass++) {
    let moved = 0;
    for (const r of order) {
      // horizontally
      let dx = cx - (r.x + r.w / 2), room = Math.abs(dx);
      if (room > EPS) {
        for (const o of list) {
          if (o === r || !(r.y < o.y + o.h - EPS && o.y < r.y + r.h - EPS)) continue;
          if (dx > 0 && o.x >= r.x + r.w - EPS) room = Math.min(room, o.x - (r.x + r.w));
          if (dx < 0 && o.x + o.w <= r.x + EPS) room = Math.min(room, r.x - (o.x + o.w));
        }
        r.x += Math.sign(dx) * room;
        moved += room;
      }
      // then vertically
      const dy = cy - (r.y + r.h / 2);
      room = Math.abs(dy);
      if (room > EPS) {
        for (const o of list) {
          if (o === r || !(r.x < o.x + o.w - EPS && o.x < r.x + r.w - EPS)) continue;
          if (dy > 0 && o.y >= r.y + r.h - EPS) room = Math.min(room, o.y - (r.y + r.h));
          if (dy < 0 && o.y + o.h <= r.y + EPS) room = Math.min(room, r.y - (o.y + o.h));
        }
        r.y += Math.sign(dy) * room;
        moved += room;
      }
    }
    if (moved < 1e-5) break;
  }
}

// Lets every box grow into free space around it (keeping its shape).
function grow(boxes, W) {
  const list = [...boxes.values()];
  const index = new Map(list.map((r, i) => [r, i]));
  // One spatial index for the whole grow, kept in step with the boxes as they change: the
  // all-pairs sweep here was O(n²) per corner, the same trap the free layout's grow already fixed.
  const space = new Space(list.map((r, i) => [i, r]), W);
  const clampIn = (x, y, w, h) => ({ x: clamp(x, 0, W - w), y: clamp(y, 0, H - h), w, h });
  for (const step of [1.08, 1.04, 1.02, 1.008]) {
    for (let round = 0, changed = true; changed && round < 5; round++) {
      changed = false;
      for (const r of [...list].sort((p, q) => p.w * p.h - q.w * q.h)) {
        const w = r.w * step, h = r.h * step;
        if (w > W || h > H) continue;
        for (const [ox, oy] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
          const n = clampIn(r.x - (w - r.w) * ox, r.y - (h - r.h) * oy, w, h);
          const at = index.get(r);
          if (space.anyOverlap(n, at)) continue;   // failed tries leave the index untouched
          space.delete(at);
          Object.assign(r, n);
          space.set(at, r);
          changed = true;
          break;
        }
      }
    }
  }
}

function collageLayout(items, W, seed = 1) {
  const n = items.length;
  if (!n) return new Map();
  // The seed is normalised to uint32 first (NaN and friends become 0, deterministically), and the
  // random sizes are dealt in id order: the same seed must give the same collage no matter what
  // order the caller listed the arts in (reconcile/import do not guarantee one).
  const rand = mulberry32((seed >>> 0) * 2654435761 + n);
  const GAP = 0.004;

  // random size for each art (area 0.4x to 2.2x), the big ones are placed first so they sit in the middle
  const byId = [...items].sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
  const list = byId
    .map((it) => ({ id: it.id, a: it.a, m: 0.4 + rand() * 1.8, noise: rand() }))
    .sort((p, q) => q.m * (0.85 + 0.3 * q.noise) - p.m * (0.85 + 0.3 * p.noise));
  const jitter = (it) => it.noise * 0.06;

  // biggest total size that still fits
  let lo = 0, hi = W, best = null;
  for (let i = 0; i < (n > 150 ? 12 : 18); i++) {
    const k = (lo + hi) / 2;
    const r = tryPack(list, k, W, jitter);
    if (r) { lo = k; best = r; } else hi = k;
  }
  if (!best) best = tryPack(list, 1e-6, W, jitter);
  // A board too small to pack even that has no collage to show; an empty board beats a throw.
  if (!best) return new Map();

  const boxes = new Map(best);
  const passes = n > 150 ? 8 : 24;
  gravity(boxes, W, passes);
  grow(boxes, W);
  gravity(boxes, W, passes);
  grow(boxes, W);

  // scale the clump up to fill the board and centre it
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes.values()) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  const M = 0.02;
  const s = Math.min((W - 2 * M) / (x1 - x0), (H - 2 * M) / (y1 - y0));
  const ox = W / 2 - ((x0 + x1) / 2) * s, oy = H / 2 - ((y0 + y1) / 2) * s;
  const out = new Map();
  for (const [id, b] of boxes) {
    // shrink each art a hair around its centre: that is the visible gap between neighbours
    const w = b.w * s, h = b.h * s;
    const g = Math.min(GAP, w * 0.2, h * 0.2);
    const nw = w - g, nh = h - g * (h / w);
    out.set(id, { x: b.x * s + ox + (w - nw) / 2, y: b.y * s + oy + (h - nh) / 2, w: nw, h: nh });
  }
  return toFractions(out, W);
}

// ---------- entry point ----------
// `mode` is "grid", "sorted" or "collage"; `sortBy` (sorted only) is one of SORT_KEYS.
export function arrange(mode, arts, ratio, seed = 1, sortBy = "name") {
  const items = arts.map((a, idx) => ({ id: a._id, a: a.width / a.height, s: a.width * a.height, name: a.name, idx }));
  const W = saneRatio(ratio);
  if (mode === "grid") return gridLayout(items, W);
  if (mode === "sorted") return sortedLayout(items, W, sortBy);
  if (mode === "collage") return collageLayout(items, W, seed);
  // An unknown mode is a programming error, not a layout choice: say so instead of silently
  // showing a collage. ("free" never reaches here; Board handles it from the saved tree.)
  throw new RangeError(`Unknown arrangement: ${String(mode)}`);
}
