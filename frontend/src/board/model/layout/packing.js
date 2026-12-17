// Finding free space without disturbing placed arts, and the first-time pack used by a new
// board / tidy. Pure geometry over boxes in W x H units. Placed arts are locked in the free
// layout: a drag, resize or add may only shrink the art being handled into an existing gap,
// never push or resize a neighbour.

import { EPS, clamp, carve } from "../../../utils/geometry.js";
import { Space } from "./spatialIndex.js";
import { H, area, inBoard } from "./trees.js";
import { MIN_ART_HEIGHT } from "../limits.js";

const BOARD_BOUNDS = (W) => ({ x0: 0, y0: 0, x1: W, y1: H });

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

function candidateLines(want, boxes, W, arrays, bounds = BOARD_BOUNDS(W)) {
  const { w, h } = want;
  const { x0, y0, x1, y1 } = bounds;
  if (w > x1 - x0 + EPS || h > y1 - y0 + EPS) return null;
  const xs = new Set([clamp(want.x, x0, x1 - w), x0, x1 - w]);
  const ys = new Set([clamp(want.y, y0, y1 - h), y0, y1 - h]);
  const n = boxes.length;
  const { bx, by, br, bb } = arrays ?? boxArrays(boxes);
  for (let i = 0; i < n; i++) {
    for (const x of [br[i], bx[i] - w]) if (x >= x0 - EPS && x <= x1 - w + EPS) xs.add(x);
    for (const y of [bb[i], by[i] - h]) if (y >= y0 - EPS && y <= y1 - h + EPS) ys.add(y);
  }
  // Nearest candidates first. Once the best cost found so far is smaller than the distance
  // to a candidate, no later one can win, so the loops stop early instead of testing every pair.
  // Distances are computed once per candidate line; the inner loop only needs the two offsets.
  const xa = [...xs].map((x) => ({ x, d: Math.abs(x - want.x) })).sort((p, q) => p.d - q.d);
  const ya = [...ys].map((y) => ({ y, d: Math.abs(y - want.y) })).sort((p, q) => p.d - q.d);
  return { xa, ya, bx, by, br, bb };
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
function coversAllY(bands, h, bounds) {
  const SLACK = 1e-9;
  const yMax = bounds.y1 - h;
  let covered = bounds.y0;
  for (const [a, b] of bands) {
    const lo = a - h + EPS + SLACK, hi = b - EPS - SLACK;
    if (hi <= lo) continue;
    if (lo > covered) return false;
    if (hi > covered) covered = hi;
  }
  return covered >= yMax;
}

// The cheapest allowed spot, with "is it free?" answered from the bands above instead of a grid
// lookup per art and pair. On a packed board almost every candidate pair is blocked, and this is the
// sweep that runs on every drag step, so the difference is the difference between 40 ms and a frame.
function freeSpotIn(want, space, boxes, W, sharedLines, bounds = BOARD_BOUNDS(W)) {
  const lines = sharedLines ?? candidateLines(want, boxes, W, undefined, bounds);
  if (!lines) return null;
  const { xa, ya, bx, by, br, bb } = lines;
  const { w, h } = want;
  const bandsByX = new Map();
  let best = null, bestCost = Infinity;
  for (const { x, d: dx } of xa) {
    if (dx >= bestCost) break;
    let bands = bandsByX.get(x);
    if (bands === undefined) { bands = blockedBands(x, w, bx, by, br, bb); bandsByX.set(x, bands); }
    if (bands && coversAllY(bands, h, bounds)) continue;          // nothing free on this line at all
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

// The closest free spot for one art among locked obstacles — the only search a drag needs.
// `want` is the desired rect (its centre is the anchor); obstacles never move. Preference:
// the largest scale that has a spot whose centre is within `nearby` (board-height units,
// Infinity for anywhere) of the desired centre, then the closest such spot. Scales step down
// from 1 to `minScale`, so the common case (fits at full size) costs a single sweep, and the
// obstacle typed arrays are built once for every scale tried. Returns {x,y,w,h,scale}|null.
const SHRINK_STEP = 0.85;
export function findFreeSpot(obstacles, want, W, { minScale = 1, nearby = Infinity, bounds = null } = {}) {
  const b = bounds ?? BOARD_BOUNDS(W);
  if (!(want.w > 0) || !(want.h > 0)) return null;
  const arrays = boxArrays(obstacles);
  const cx = want.x + want.w / 2, cy = want.y + want.h / 2;
  const floor = clamp(Number.isFinite(minScale) ? minScale : 1, 1e-9, 1);
  for (let s = 1; ; s *= SHRINK_STEP) {
    const scale = Math.max(s, floor);
    const w = want.w * scale, h = want.h * scale;
    if (w <= b.x1 - b.x0 + EPS && h <= b.y1 - b.y0 + EPS) {
      const sized = { x: cx - w / 2, y: cy - h / 2, w, h };
      const lines = candidateLines(sized, obstacles, W, arrays, b);
      const spot = freeSpotIn(sized, null, obstacles, W, lines, b);
      if (spot && Math.hypot(spot.x + w / 2 - cx, spot.y + h / 2 - cy) <= nearby) {
        return { ...spot, scale };
      }
    }
    if (scale <= floor) return null;
  }
}

// The smallest scale at which an art of height `h` may be placed: the absolute floor, or 1
// when the art is already at/below it (never shrink a tiny art further, never grow it either).
export const minScaleFor = (h) => (h > MIN_ART_HEIGHT ? MIN_ART_HEIGHT / h : 1);

// Edge-to-edge distance between two rects (0 when they touch or overlap), in board units.
const rectDistance = (a, b) => {
  const dx = Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)));
  const dy = Math.max(0, Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)));
  return Math.hypot(dx, dy);
};

// Step 3 of the drag ghost logic: the best smaller space near the asked footprint. Spaces are
// enumerated as true free rectangles (x-intervals between obstacle edges × free y-bands
// between obstacles) over a region around the footprint, so the recommended rect is the
// largest edge-to-edge fit the space admits — computed in the full space, never clipped by
// the zone border, so the recommendation stays the same size while the art drags away and
// only expires when the space leaves the zone (rect-to-rect distance over `zone`). Placement
// inside the space is the point nearest the asked footprint's centre (clamped into the
// space's placement range; largest scale first, then smallest centre distance, then corner
// distance). `asked` is the full-size footprint at the pointer; `obstacles` must already
// include the dragged art's home rect when it is to be excluded from recommendations.
// Returns {x,y,w,h,scale} or null when no space qualifies.
export function findShrunkSpot(obstacles, asked, W, { minScale = 1, zone = 0, bounds = null } = {}) {
  const b = bounds ?? BOARD_BOUNDS(W);
  if (!(asked.w > 0) || !(asked.h > 0)) return null;
  const floor = clamp(Number.isFinite(minScale) ? minScale : 1, 1e-9, 1);
  // Search region: any qualifying rect (within `zone` of the footprint, at most asked-sized)
  // lies inside the footprint expanded by zone + its own size on each side.
  const z = {
    x0: Math.max(b.x0, asked.x - zone - asked.w), x1: Math.min(b.x1, asked.x + asked.w + zone + asked.w),
    y0: Math.max(b.y0, asked.y - zone - asked.h), y1: Math.min(b.y1, asked.y + asked.h + zone + asked.h),
  };
  if (z.x1 - z.x0 < asked.w * floor - EPS || z.y1 - z.y0 < asked.h * floor - EPS) return null;
  const obs = obstacles.filter((o) => o.x < z.x1 - EPS && o.x + o.w > z.x0 + EPS && o.y < z.y1 - EPS && o.y + o.h > z.y0 + EPS);
  const n = obs.length;
  const ox = new Float64Array(n), oy = new Float64Array(n), oright = new Float64Array(n), obottom = new Float64Array(n);
  const xEdges = [z.x0, z.x1];
  for (let i = 0; i < n; i++) {
    const o = obs[i];
    ox[i] = o.x; oy[i] = o.y; oright[i] = o.x + o.w; obottom[i] = o.y + o.h;
    xEdges.push(clamp(o.x, z.x0, z.x1), clamp(o.x + o.w, z.x0, z.x1));
  }
  const xs = [...new Set(xEdges)].sort((p, q) => p - q);
  const askedCorners = [
    [asked.x, asked.y], [asked.x + asked.w, asked.y],
    [asked.x, asked.y + asked.h], [asked.x + asked.w, asked.y + asked.h],
  ];
  const acx = asked.x + asked.w / 2, acy = asked.y + asked.h / 2;
  let best = null;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const l = xs[i], r = xs[j], gw = r - l;
      if (gw < asked.w * floor - EPS) continue;
      // Prune intervals that can no longer tie the best scale found so far.
      if (best && gw / asked.w < best.scale - 1e-9) continue;
      // Free y-bands for this x-interval: the obstacles crossing it, merged.
      const blocked = [];
      for (let k = 0; k < n; k++) {
        if (ox[k] < r - EPS && oright[k] > l + EPS) {
          const a = Math.max(oy[k], z.y0), c = Math.min(obottom[k], z.y1);
          if (c > a + EPS) blocked.push([a, c]);
        }
      }
      blocked.sort((p, q) => p[0] - q[0]);
      const bands = [];
      let cursor = z.y0;
      for (const [a, c] of blocked) {
        if (a > cursor + EPS) bands.push([cursor, a]);
        cursor = Math.max(cursor, c);
      }
      if (cursor < z.y1 - EPS) bands.push([cursor, z.y1]);
      for (const [t, bb] of bands) {
        const gh = bb - t;
        if (gh < asked.h * floor - EPS) continue;
        if (best && gh / asked.h < best.scale - 1e-9) continue;
        const s = Math.min(gw / asked.w, gh / asked.h, 1);
        if (s < floor - EPS) continue;
        const w = asked.w * s, h = asked.h * s;
        // Clamp the asked centre into the space's placement range: the true closest placement
        // (not just the band corners), so a tall band doesn't push the ghost to its top/bottom
        // edge when the pointer is in the middle, and near-zone fits are not rejected.
        const x = clamp(acx - w / 2, l, r - w), y = clamp(acy - h / 2, t, bb - h);
        if (rectDistance({ x, y, w, h }, asked) > zone) continue;
        let cornerD = Infinity;
        for (const [rx, ry] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
          for (const [ax, ay] of askedCorners) cornerD = Math.min(cornerD, Math.hypot(rx - ax, ry - ay));
        }
        const centreD = Math.hypot(x + w / 2 - acx, y + h / 2 - acy);
        if (!best || s > best.scale + 1e-9
          || (Math.abs(s - best.scale) <= 1e-9 && (centreD < best.centreD - 1e-9
            || (Math.abs(centreD - best.centreD) <= 1e-9 && cornerD < best.cornerD)))) {
          best = { x, y, w, h, scale: s, cornerD, centreD };
        }
      }
    }
  }
  return best ? { x: best.x, y: best.y, w: best.w, h: best.h, scale: best.scale } : null;
}

// Add one new art into an existing gap, at the typical size (the median placed art's area)
// shrunk towards the minimum only as far as a gap requires. Placed arts never move or resize;
// null means no gap fits even at the minimum, and the caller must refuse the art (the upload
// flow checks this before committing, so the repack fallback in reconcile is only a safety
// net for inconsistent saved data, never a user-visible add).
export function insert(boxes, id, aspect, W) {
  const areas = [...boxes.values()].map(area).sort((p, q) => p - q);
  const typical = areas.length ? areas[Math.floor(areas.length / 2)] : (W * H) / 4;
  const k = Math.min(1, W / Math.sqrt(typical * aspect), H / Math.sqrt(typical / aspect));
  const pref = { x: 0, y: 0, w: Math.sqrt(typical * aspect) * k, h: Math.sqrt(typical / aspect) * k };
  const spot = findFreeSpot([...boxes.values()], pref, W, { minScale: minScaleFor(pref.h) });
  if (!spot) return null;
  return new Map(boxes).set(id, { x: spot.x, y: spot.y, w: spot.w, h: spot.h });
}

// Place several arts into free space one at a time, in order (earlier arts claim gaps first):
// the shared simulation behind the upload dialog's per-file "no space" rows and the commit-time
// check in planBoardAdditions, so both agree on which arts fit. `items` are {id, aspect};
// returns the resulting boxes and the ids that were placed (the rest had no fitting gap).
export function insertAll(boxes, items, W) {
  let current = boxes;
  const placed = new Set();
  for (const item of items) {
    const next = insert(current, item.id, item.aspect, W);
    if (next) { current = next; placed.add(item.id); }
  }
  return { boxes: current, placed };
}

// ---------- first-time packing (only used when there is no arrangement to preserve) ----------
function tryPack(items, k, W) {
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

function grow(placed, W) {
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

export function pack(list, W) {
  const n = list.length;
  if (!n) return new Map();
  // Every item's area is exactly `k`, so the feasible maximum cannot exceed (W*H)/n: the old
  // bisection from W*H spent floor(log2 n) probes halving down to that point, and they always
  // failed. Start the search there and keep the same total probe count, which saves the dead
  // probes while leaving the packed result bit-for-bit identical.
  const skip = Math.floor(Math.log2(n));
  let lo = 0, hi = (W * H) / 2 ** skip, best = null;
  for (let i = skip; i < 20; i++) {
    const k = (lo + hi) / 2;
    const result = tryPack(list, k, W);
    if (result) { lo = k; best = result; } else hi = k;
  }
  if (best) grow(best, W);
  return best;
}
