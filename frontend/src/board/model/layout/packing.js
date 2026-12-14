// Finding and freeing space: candidate spots, settling displaced arts, inserting one new art, and
// the first-time pack used by a new board / tidy. Pure geometry over boxes in W x H units.

import { EPS, clamp, carve, overlaps } from "../../../utils/geometry.js";
import { Space } from "./spatialIndex.js";
import { H, area, inBoard, scaled } from "./trees.js";

const MIN_OWN_SHRINK = 0.6;          // one art shrinks at most this far before everyone helps

// Positions worth trying: where it already is, the board edges, and flush against other arts.
// The candidate lines are the same for every query on the same board; only the order by distance
// to `want` changes, so they are built once here and read by both sweeps below.
// The boxes as parallel typed arrays: both sweeps ask "which arts cross this x line?" once per
// candidate line, and reading numbers is much cheaper than chasing {"x" | "y" | "w" | "h"} shapes.
function boxArrays(boxes) {
  const n = boxes.length;
  const bx = new Float64Array(n), by = new Float64Array(n);
  const br = new Float64Array(n), bb = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const o = boxes[i];
    bx[i] = o.x; by[i] = o.y; br[i] = o.x + o.w; bb[i] = o.y + o.h;
  }
  return { bx, by, br, bb };
}

function candidateLines(want, boxes, W) {
  const { w, h } = want;
  if (w > W + EPS || h > H + EPS) return null;
  const xs = new Set([clamp(want.x, 0, W - w), 0, W - w]);
  const ys = new Set([clamp(want.y, 0, H - h), 0, H - h]);
  const n = boxes.length;
  const { bx, by, br, bb } = boxArrays(boxes);
  for (let i = 0; i < n; i++) {
    for (const x of [br[i], bx[i] - w]) if (x >= -EPS && x <= W - w + EPS) xs.add(x);
    for (const y of [bb[i], by[i] - h]) if (y >= -EPS && y <= H - h + EPS) ys.add(y);
  }
  // Nearest candidates first. Once the best cost found so far is smaller than the distance
  // to a candidate, no later one can win, so the loops stop early instead of testing every pair.
  // Distances are computed once per candidate line; the inner loop only needs the two offsets.
  const xa = [...xs].map((x) => ({ x, d: Math.abs(x - want.x) })).sort((p, q) => p.d - q.d);
  const ya = [...ys].map((y) => ({ y, d: Math.abs(y - want.y) })).sort((p, q) => p.d - q.d);
  return { xa, ya, bx, by, br, bb };
}

// Returns the cheapest allowed position. `cost` returns Infinity for "not allowed".
export function bestSpot(want, boxes, cost, W) {
  const lines = candidateLines(want, boxes, W);
  if (!lines) return null;
  const { xa, ya } = lines;
  const { w, h } = want;
  let best = null, bestCost = Infinity;
  for (const { x, d: dx } of xa) {
    if (dx >= bestCost) break;
    for (const { y, d: dy } of ya) {
      if (dy >= bestCost) break;               // can't win, and neither can any further y
      const dist = Math.hypot(dx, dy);
      if (dist >= bestCost) break;
      const spot = { x, y, w, h };
      const c = cost(spot, dist);
      if (c < bestCost) { bestCost = c; best = spot; }
    }
  }
  return best;
}

// The blocked y bands on one candidate x line: every art whose columns the spot crosses, merged.
// `null` means the whole line is free.
function blockedBands(x, w, bx, by, br, bb) {
  const top = x + w - EPS;
  let bands = null;
  for (let i = 0; i < bx.length; i++) {
    if (!(x < br[i] - EPS && bx[i] < top)) continue;
    (bands ??= []).push([by[i], bb[i]]);
  }
  if (!bands) return null;
  bands.sort((p, q) => p[0] - q[0]);
  let write = 0;
  for (let read = 1; read < bands.length; read++) {
    if (bands[read][0] <= bands[write][1]) {
      if (bands[read][1] > bands[write][1]) bands[write][1] = bands[read][1];
    } else bands[++write] = bands[read];
  }
  bands.length = write + 1;
  return bands;
}

// True when the bands on one x line, taken a hair narrower than they really are, cover every y the
// art could take. Shrinking makes the answer one-sided and safe: a line this rejects really has no
// free spot, while a line it keeps still goes through the exact scan below.
function coversAllY(bands, h) {
  const SLACK = 1e-9;
  const yMax = H - h;
  let covered = 0;
  for (const [a, b] of bands) {
    const lo = a - h + EPS + SLACK, hi = b - EPS - SLACK;
    if (hi <= lo) continue;
    if (lo > covered) return false;
    if (hi > covered) covered = hi;
  }
  return covered >= yMax;
}

// The same answer as `bestSpot(want, boxes, (s, d) => space.anyOverlap(s) ? Infinity : d, W)`, but
// "is it free?" is answered from the bands above instead of a grid lookup per art and pair. On a
// packed board almost every candidate pair is blocked, and this is the sweep that runs on every drag
// step, so the difference is the difference between 40 ms and a frame.
export function freeSpotIn(want, space, boxes, W) {
  const lines = candidateLines(want, boxes, W);
  if (!lines) return null;
  const { xa, ya, bx, by, br, bb } = lines;
  const { w, h } = want;
  const bandsByX = new Map();
  let best = null, bestCost = Infinity;
  for (const { x, d: dx } of xa) {
    if (dx >= bestCost) break;
    let bands = bandsByX.get(x);
    if (bands === undefined) { bands = blockedBands(x, w, bx, by, br, bb); bandsByX.set(x, bands); }
    if (bands && coversAllY(bands, h)) continue;          // nothing free on this line at all
    for (const { y, d: dy } of ya) {
      if (dy >= bestCost) break;
      const dist = Math.hypot(dx, dy);
      if (dist >= bestCost) break;
      if (bands && hitBand(bands, y, h)) continue;
      bestCost = dist; best = { x, y, w, h };
    }
  }
  return best;
}

// True if a spot of height `h` at `y` touches one of the bands (the exact `overlaps` test on one axis).
function hitBand(bands, y, h) {
  for (let i = 0; i < bands.length; i++) {
    const band = bands[i];
    if (band[0] >= y + h - EPS) return false;              // bands are sorted: no later one can hit
    if (y < band[1] - EPS && band[0] < y + h - EPS) return true;
  }
  return false;
}

// The push sweep: the cheapest spot where the art either fits or only pushes smaller arts.
// `hard` are the arts that can never be pushed (locked, or at least as big as `want`); they are
// enough to reject most candidate spots, and only the survivors pay for a real overlap count.
function pushSpot(want, space, boxes, hardBoxes, W) {
  const lines = candidateLines(want, boxes, W);
  if (!lines) return null;
  const { xa, ya } = lines;
  const { w, h } = want;
  const hard = boxArrays(hardBoxes);
  const bandsByX = new Map();
  const spot = { x: 0, y: 0, w, h };
  let best = null, bestCost = Infinity;
  for (const { x, d: dx } of xa) {
    if (dx >= bestCost) break;
    let bands = bandsByX.get(x);
    if (bands === undefined) {
      bands = blockedBands(x, w, hard.bx, hard.by, hard.br, hard.bb);
      bandsByX.set(x, bands);
    }
    if (bands && coversAllY(bands, h)) continue;
    for (const { y, d: dy } of ya) {
      if (dy >= bestCost) break;
      const dist = Math.hypot(dx, dy);
      if (dist >= bestCost) break;
      if (bands && hitBand(bands, y, h)) continue;
      spot.x = x; spot.y = y;
      const cost = space.countOverlap(spot) * 10 + dist;
      if (cost < bestCost) { bestCost = cost; best = { x, y, w, h }; }
    }
  }
  return best;
}

export const freeSpot = (want, obstacles, W) =>
  freeSpotIn(want, new Space(obstacles.map((b, i) => [i, b]), W), obstacles, W);

// Find homes for the arts in `queue`. `settled` are arts that currently stay put.
// `locked` ids may never be pushed. Returns Map(id -> box), or null if it can't be done.
export function settle(settled, queue, locked, W) {
  const space = new Space(settled, W);
  const waiting = [...queue];
  while (waiting.length) {
    waiting.sort((p, q) => area(q[1]) - area(p[1]));
    const [id, want] = waiting.shift();
    const others = [...space.map.values()];

    // same size, free space
    let spot = freeSpotIn(want, space, others, W);

    // same size, pushing smaller arts (fewest and nearest wins)
    if (!spot) {
      const wantArea = area(want);
      const hard = [];
      for (const [other, o] of space.map) {
        if (locked.has(other) || area(o) >= wantArea - EPS) hard.push(o);
      }
      spot = pushSpot(want, space, others, hard, W);
      if (spot) {
        for (const [other, o] of space.overlapping(spot)) { space.delete(other); waiting.push([other, o]); }
      }
    }

    // shrink just this one
    for (let k = 0.95; !spot && k >= MIN_OWN_SHRINK; k -= 0.05) spot = freeSpotIn(scaled(want, k, W), space, others, W);

    if (!spot) return null;
    space.set(id, spot);
    locked.add(id);              // placed once, never pushed again (so this always ends)
  }
  return space.map;
}

// Put `fixed` (the art the user is handling) where asked and move only what it hits.
export function makeRoom(boxes, id, target, W) {
  // Nothing in the way: the common case while dragging over free space. Returning here avoids
  // building a spatial index for a board nothing is going to move on.
  let blocked = false;
  for (const [other, box] of boxes) {
    if (other !== id && overlaps(box, target)) { blocked = true; break; }
  }
  if (!blocked) {
    const result = new Map(boxes);
    result.set(id, target);
    return result;
  }

  for (let round = 0, k = 1; round < 40; round++, k *= 0.95) {

    const settled = new Map(), queue = [];
    for (const [other, box] of boxes) {
      if (other === id) continue;
      const b = k === 1 ? box : scaled(box, k, W);
      if (overlaps(b, target)) queue.push([other, b]);
      else settled.set(other, b);
    }
    settled.set(id, target);
    const result = settle(settled, queue, new Set([id]), W);
    if (result) return result;
  }
  return null;
}

// Add one new art without disturbing the others unless there is no room.
export function insert(boxes, id, aspect, W) {
  const areas = [...boxes.values()].map(area).sort((p, q) => p - q);
  const typical = areas.length ? areas[Math.floor(areas.length / 2)] : (W * H) / 4;
  const sized = (s) => {
    const k = Math.min(1, W / Math.sqrt(s * aspect), H / Math.sqrt(s / aspect));
    return { x: 0, y: 0, w: Math.sqrt(s * aspect) * k, h: Math.sqrt(s / aspect) * k };
  };

  for (let round = 0, k = 1; round < 60; round++, k *= 0.93) {
    // The obstacles do not move while the newcomer tries its five sizes, so index them once.
    const current = k === 1 ? boxes : new Map([...boxes].map(([i, b]) => [i, scaled(b, k, W)]));
    const obstacles = [...current.values()];
    const space = new Space(current, W);
    // an existing gap: only the newcomer adapts to it

    for (let s = 1; s >= 0.6; s -= 0.1) {
      const spot = freeSpotIn(sized(typical * k * k * s), space, obstacles, W);
      if (spot) return new Map(current).set(id, spot);
    }
    // shuffle a few smaller arts to open a gap
    const result = settle(current, [[id, sized(typical * k * k)]], new Set(), W);
    if (result) return result;
  }
  return null;
}

// ---------- first-time packing (only used when there is no arrangement to preserve) ----------
export function tryPack(items, k, W) {
  let free = [{ x: 0, y: 0, w: W, h: H }];
  const placed = new Map();
  for (const it of items) {
    const w = Math.sqrt(k * it.a), h = Math.sqrt(k / it.a);
    let best = null, bestScore = Infinity;
    for (const f of free) {
      if (w > f.w + EPS || h > f.h + EPS) continue;
      const score = Math.hypot(f.x + w / 2, f.y + h / 2) + 0.2 * Math.min(f.w - w, f.h - h);
      if (score < bestScore) { bestScore = score; best = { x: f.x, y: f.y, w, h }; }
    }
    if (!best) return null;
    placed.set(it.id, best);
    free = carve(free, best);
  }
  return placed;
}

export function grow(placed, W) {
  const all = [...placed.values()];
  const index = new Map(all.map((r, i) => [r, i]));
  // One index for the whole grow, kept in step with the boxes as they change: rebuilding it per
  // round was most of the cost of a fresh arrangement.
  const space = new Space(all.map((r, i) => [i, r]), W);
  for (const step of [1.12, 1.06, 1.03, 1.01, 1.003]) {
    let changed = true;
    for (let round = 0; changed && round < 6; round++) {
      changed = false;
      for (const r of [...all].sort((p, q) => area(p) - area(q))) {
        const w = r.w * step, h = r.h * step, dw = w - r.w, dh = h - r.h;
        if (w > W || h > H) continue;
        for (const [ox, oy] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
          const n = inBoard(r.x - dw * ox, r.y - dh * oy, w, h, W);
          const at = index.get(r);
          space.delete(at);
          if (space.anyOverlap(n)) { space.set(at, r); continue; }
          Object.assign(r, n);
          space.set(at, r);
          changed = true;
          break;
        }
      }
    }
  }
}

export function pack(list, W) {
  let lo = 0, hi = W * H, best = null;
  for (let i = 0; i < 20; i++) {
    const k = (lo + hi) / 2;
    const result = tryPack(list, k, W);
    if (result) { lo = k; best = result; } else hi = k;
  }
  if (best) grow(best, W);
  return best;
}
