// Test-only snapshot of src/utils/layout.js as it was at the start of the rework (phase 0).
// The app never imports anything from tests/legacy: it exists so tests/equivalence.mjs can prove
// that optimising the real layout engine does not change a single rectangle. Do not edit this copy
// to follow app changes; if layout behaviour is meant to change, that needs an ADR and a new fixture.

// Collage layout engine. Every art has its own size and shape. No overlaps, no stretching.
// Rule for every change: touch as little as possible.
//   1. arts that aren't in the way don't move
//   2. an art that is in the way shifts to the nearest free spot, same size
//   3. if there is no spot, it may push SMALLER arts out of the way, same size
//   4. only then does that one art shrink
//   5. only if even that fails (board full) does everything else shrink a little
// A leaf is { id, a: width/height, r: [x, y, w, h] }.

import { EPS, carve, clamp, overlaps } from "./geometry.js";

export const DEFAULT_BOARD_RATIO = 16 / 9;
// All layout maths works in units where the board's height is 1 and its width is `ratio`. The ratio is
// passed in by the caller (never kept in module state), so two boards can be laid out in the same
// session and a window resize can never let a stale shape leak into a calculation.
const H = 1;
const SNAP = 0.02;                   // a dragged art sticks to edges this close (fraction of height)
const MIN_OWN_SHRINK = 0.6;          // one art shrinks at most this far before everyone helps

export const aspectMap = (arts) => new Map(arts.map((a) => [a._id, a.width / a.height]));

// The largest rectangle of the given shape (width / height) that fits centred in cell `r`. `ratio` is
// the board's width / height as it is on screen right now; during a window resize that is ahead of the
// saved layout's ratio, and using the old one would stretch the art.
export function fitRect(r, aspect, ratio = DEFAULT_BOARD_RATIO) {
  const w = Math.min(r.w, (r.h * aspect) / ratio);
  const h = (w * ratio) / aspect;
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}

// ---------- the saved "tree" is just a chain of leaves ----------
function leaves(tree) {
  const out = [], stack = tree ? [tree] : [];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    if (n.id !== undefined) out.push(n);
    else stack.push(n.b, n.a);
  }
  return out;
}
const chain = (list) =>
  list.reduceRight((rest, leaf) => (rest ? { dir: "h", f: 0.5, a: leaf, b: rest } : leaf), null);

export const computeRects = (tree) =>
  new Map(leaves(tree).filter((l) => l.r).map((l) => [l.id, { x: l.r[0], y: l.r[1], w: l.r[2], h: l.r[3] }]));

// ---------- geometry (all in W x H units) ----------
const area = (r) => r.w * r.h;
const toBox = (l, W) => ({ x: l.r[0] * W, y: l.r[1], w: l.r[2] * W, h: l.r[3] });
const toLeaf = (l, b, W) => ({ id: l.id, a: l.a, r: [b.x / W, b.y, b.w / W, b.h] });
const inBoard = (x, y, w, h, W) => ({ x: clamp(x, 0, W - w), y: clamp(y, 0, H - h), w, h });
const scaled = (b, k, W) => inBoard(b.x + (b.w * (1 - k)) / 2, b.y + (b.h * (1 - k)) / 2, b.w * k, b.h * k, W);

// Positions worth trying: where it already is, the board edges, and flush against other arts.
// Returns the cheapest allowed one. `cost` returns Infinity for "not allowed".
function bestSpot(want, boxes, cost, W) {
  const { w, h } = want;
  if (w > W + EPS || h > H + EPS) return null;
  const xs = new Set([clamp(want.x, 0, W - w), 0, W - w]);
  const ys = new Set([clamp(want.y, 0, H - h), 0, H - h]);
  for (const o of boxes) {
    for (const x of [o.x + o.w, o.x - w]) if (x >= -EPS && x <= W - w + EPS) xs.add(x);
    for (const y of [o.y + o.h, o.y - h]) if (y >= -EPS && y <= H - h + EPS) ys.add(y);
  }
  // Nearest candidates first. Once the best cost found so far is smaller than the distance
  // to a candidate, no later one can win, so the loops stop early instead of testing every pair.
  const xa = [...xs].sort((p, q) => Math.abs(p - want.x) - Math.abs(q - want.x));
  const ya = [...ys].sort((p, q) => Math.abs(p - want.y) - Math.abs(q - want.y));
  let best = null, bestCost = Infinity;
  for (const x of xa) {
    const dx = Math.abs(x - want.x);
    if (dx >= bestCost) break;
    for (const y of ya) {
      const dist = Math.hypot(x - want.x, y - want.y);
      if (dist >= bestCost) break;               // can't win, and neither can any further y
      const spot = { x, y, w, h };
      const c = cost(spot, dist);
      if (c < bestCost) { bestCost = c; best = spot; }
    }
  }
  return best;
}

// A coarse grid over the board, so "does this box hit anything?" only looks at the few arts in the
// cells it covers instead of at every art. This is what keeps dragging smooth with hundreds of arts.
const GRID_COLS = 24, GRID_ROWS = 14;
class Space {
  constructor(entries = [], W = DEFAULT_BOARD_RATIO) {
    this.W = W;
    this.map = new Map();
    this.cells = new Map();
    this.cw = W / GRID_COLS;
    this.ch = H / GRID_ROWS;
    this.seen = new Map();   // id -> stamp of the last query that visited it (so a big art isn't visited once per cell)
    this.stamp = 0;
    for (const [id, box] of entries) this.set(id, box);
  }
  col(x) { return clamp(Math.floor(x / this.cw), 0, GRID_COLS - 1); }
  row(y) { return clamp(Math.floor(y / this.ch), 0, GRID_ROWS - 1); }
  set(id, box) {
    this.delete(id);
    this.map.set(id, box);
    const c1 = this.col(box.x + box.w), r1 = this.row(box.y + box.h);
    for (let r = this.row(box.y); r <= r1; r++) {
      for (let c = this.col(box.x); c <= c1; c++) {
        const k = r * GRID_COLS + c;
        let cell = this.cells.get(k);
        if (!cell) this.cells.set(k, (cell = new Set()));
        cell.add(id);
      }
    }
  }
  delete(id) {
    const box = this.map.get(id);
    if (!box) return;
    const c1 = this.col(box.x + box.w), r1 = this.row(box.y + box.h);
    for (let r = this.row(box.y); r <= r1; r++) for (let c = this.col(box.x); c <= c1; c++) this.cells.get(r * GRID_COLS + c)?.delete(id);
    this.map.delete(id);
  }
  // true if `s` hits any art
  anyOverlap(s) {
    const c1 = this.col(s.x + s.w), r1 = this.row(s.y + s.h);
    for (let r = this.row(s.y); r <= r1; r++) {
      for (let c = this.col(s.x); c <= c1; c++) {
        const cell = this.cells.get(r * GRID_COLS + c);
        if (!cell) continue;
        for (const id of cell) if (overlaps(s, this.map.get(id))) return true;
      }
    }
    return false;
  }
  // calls visit(id, box) once for every art `s` hits; visit returns true to stop early
  forEachOverlap(s, visit) {
    const stamp = ++this.stamp;
    const c1 = this.col(s.x + s.w), r1 = this.row(s.y + s.h);
    for (let r = this.row(s.y); r <= r1; r++) {
      for (let c = this.col(s.x); c <= c1; c++) {
        const cell = this.cells.get(r * GRID_COLS + c);
        if (!cell) continue;
        for (const id of cell) {
          if (this.seen.get(id) === stamp) continue;
          this.seen.set(id, stamp);
          const box = this.map.get(id);
          if (overlaps(s, box) && visit(id, box)) return;
        }
      }
    }
  }
  overlapping(s) {
    const found = new Map();
    this.forEachOverlap(s, (id, box) => { found.set(id, box); return false; });
    return found;
  }
}

const freeSpotIn = (want, space, boxes, W) =>
  bestSpot(want, boxes, (s, d) => (space.anyOverlap(s) ? Infinity : d), W);
const freeSpot = (want, obstacles, W) =>
  freeSpotIn(want, new Space(obstacles.map((b, i) => [i, b]), W), obstacles, W);

// Find homes for the arts in `queue`. `settled` are arts that currently stay put.
// `locked` ids may never be pushed. Returns Map(id -> box), or null if it can't be done.
function settle(settled, queue, locked, W) {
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
      let pushed = 0, blocked = false;
      const visit = (other, o) => {
        if (locked.has(other) || area(o) >= wantArea - EPS) { blocked = true; return true; }
        pushed++;
        return false;
      };
      spot = bestSpot(want, others, (s, dist) => {
        pushed = 0;
        blocked = false;
        space.forEachOverlap(s, visit);
        return blocked ? Infinity : pushed * 10 + dist;
      }, W);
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
function makeRoom(boxes, id, target, W) {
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
function insert(boxes, id, aspect, W) {
  const areas = [...boxes.values()].map(area).sort((p, q) => p - q);
  const typical = areas.length ? areas[Math.floor(areas.length / 2)] : (W * H) / 4;
  const sized = (s) => {
    const k = Math.min(1, W / Math.sqrt(s * aspect), H / Math.sqrt(s / aspect));
    return { x: 0, y: 0, w: Math.sqrt(s * aspect) * k, h: Math.sqrt(s / aspect) * k };
  };

  for (let round = 0, k = 1; round < 60; round++, k *= 0.93) {
    const current = new Map([...boxes].map(([i, b]) => [i, k === 1 ? b : scaled(b, k, W)]));
    // an existing gap: only the newcomer adapts to it
    for (let s = 1; s >= 0.6; s -= 0.1) {
      const spot = freeSpot(sized(typical * k * k * s), [...current.values()], W);
      if (spot) return current.set(id, spot);
    }
    // shuffle a few smaller arts to open a gap
    const result = settle(current, [[id, sized(typical * k * k)]], new Set(), W);
    if (result) return result;
  }
  return null;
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
  for (const step of [1.12, 1.06, 1.03, 1.01, 1.003]) {
    let changed = true;
    for (let round = 0; changed && round < 6; round++) {
      changed = false;
      for (const r of [...all].sort((p, q) => area(p) - area(q))) {
        const w = r.w * step, h = r.h * step, dw = w - r.w, dh = h - r.h;
        if (w > W || h > H) continue;
        for (const [ox, oy] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
          const n = inBoard(r.x - dw * ox, r.y - dh * oy, w, h, W);
          if (all.some((q) => q !== r && overlaps(n, q))) continue;
          Object.assign(r, n);
          changed = true;
          break;
        }
      }
    }
  }
}

function pack(list, W) {
  let lo = 0, hi = W * H, best = null;
  for (let i = 0; i < 20; i++) {
    const k = (lo + hi) / 2;
    const result = tryPack(list, k, W);
    if (result) { lo = k; best = result; } else hi = k;
  }
  if (best) grow(best, W);
  return best;
}

// ---------- public operations ----------
const build = (list, boxes, W) => chain(list.map((l) => toLeaf(l, boxes.get(l.id), W)));
const boxMap = (list, W) => new Map(list.map((l) => [l.id, toBox(l, W)]));

export function reconcile(tree, arts, ratio = DEFAULT_BOARD_RATIO) {
  const W = ratio;
  const aspects = aspectMap(arts);
  const old = leaves(tree);
  const list = old.filter((l) => l.r && aspects.has(l.id));
  const present = new Set(list.map((l) => l.id));
  const fresh = arts.filter((a) => !present.has(a._id)).map((a) => ({ id: a._id, a: aspects.get(a._id) }));
  if (!fresh.length && list.length === old.length) return tree;
  if (!list.length) {
    const packed = fresh.length ? pack(fresh, W) : null;
    return packed ? build(fresh, packed, W) : null;
  }

  // deleted arts just leave their space free; new ones are added one at a time
  let boxes = boxMap(list, W);
  const all = [...list];
  for (const leaf of fresh) {
    const next = insert(boxes, leaf.id, leaf.a, W);
    if (!next) {
      // no room even after shrinking: lay everything out again rather than leave the art invisible
      const everyone = arts.map((a) => ({ id: a._id, a: aspects.get(a._id) }));
      const packed = pack(everyone, W);
      return packed ? build(everyone, packed, W) : tree;
    }
    boxes = next;
    all.push(leaf);
  }
  return build(all, boxes, W);
}

// ---------- smart snapping ----------
// Lines an art can line up with on one axis: the board's edges and middle, and the left / right /
// middle of every other art. `lo`..`hi` is how far the line reaches along the other axis.
function targetsOf(others, axis, W) {
  const out = axis === "x"
    ? [{ p: 0, lo: 0, hi: H }, { p: W / 2, lo: 0, hi: H }, { p: W, lo: 0, hi: H }]
    : [{ p: 0, lo: 0, hi: W }, { p: H / 2, lo: 0, hi: W }, { p: H, lo: 0, hi: W }];
  for (const o of others) {
    const [p0, len, lo, hi] = axis === "x" ? [o.x, o.w, o.y, o.y + o.h] : [o.y, o.h, o.x, o.x + o.w];
    out.push({ p: p0, lo, hi }, { p: p0 + len, lo, hi }, { p: p0 + len / 2, lo, hi });
  }
  return out;
}

// Moves `pos` (the start of something `size` long) so its start, middle or end lands on the closest
// target line within `thr`. Returns the new position and the target lines it now sits on.
function snapAxis(pos, size, targets, thr) {
  const offsets = [0, size / 2, size];
  let delta = null;
  for (const off of offsets) {
    for (const t of targets) {
      const d = t.p - (pos + off);
      if (Math.abs(d) <= thr && (delta === null || Math.abs(d) < Math.abs(delta))) delta = d;
    }
  }
  if (delta === null) return { pos, hits: [] };
  const next = pos + delta;
  const hits = targets.filter((t) => offsets.some((off) => Math.abs(t.p - (next + off)) < 1e-6));
  return { pos: next, hits };
}

// Turns the lines an art snapped to into guide lines to draw: { o: "v" | "h", p, a, b } in W x H units.
// A vertical guide runs from the highest to the lowest of the arts it lines up (and the dragged one).
function guidesFor(box, xHits, yHits) {
  const guides = [];
  const seen = new Set();
  for (const t of xHits) {
    if (seen.has(`v${t.p.toFixed(6)}`)) continue;
    seen.add(`v${t.p.toFixed(6)}`);
    const same = xHits.filter((q) => Math.abs(q.p - t.p) < 1e-6);
    guides.push({ o: "v", p: t.p, a: Math.min(box.y, ...same.map((q) => q.lo)), b: Math.max(box.y + box.h, ...same.map((q) => q.hi)) });
  }
  for (const t of yHits) {
    if (seen.has(`h${t.p.toFixed(6)}`)) continue;
    seen.add(`h${t.p.toFixed(6)}`);
    const same = yHits.filter((q) => Math.abs(q.p - t.p) < 1e-6);
    guides.push({ o: "h", p: t.p, a: Math.min(box.x, ...same.map((q) => q.lo)), b: Math.max(box.x + box.w, ...same.map((q) => q.hi)) });
  }
  return guides;
}

// point = where the CENTRE of the dragged art should go, as fractions of the board.
// `snap` is how close (in board heights) an edge or middle has to be to stick. Returns the new
// tree and the guide lines to show. The art itself ends up exactly where the guides say; the
// arts it lands on are pushed out of the way.
export function moveLeafSmart(tree, id, point, snap = SNAP, ratio = DEFAULT_BOARD_RATIO) {
  const W = ratio;
  if (!Number.isFinite(point.u) || !Number.isFinite(point.v)) return { tree, guides: [] };
  const list = leaves(tree);
  const boxes = boxMap(list, W);
  const me = boxes.get(id);
  if (!me) return { tree, guides: [] };
  const others = [...boxes].filter(([i]) => i !== id).map(([, b]) => b);
  const sx = snapAxis(clamp(point.u * W - me.w / 2, 0, W - me.w), me.w, targetsOf(others, "x", W), snap);
  const sy = snapAxis(clamp(point.v * H - me.h / 2, 0, H - me.h), me.h, targetsOf(others, "y", W), snap);
  const target = inBoard(sx.pos, sy.pos, me.w, me.h, W);
  const result = makeRoom(boxes, id, target, W);
  if (!result) return { tree, guides: [] };
  return { tree: build(list, result, W), guides: guidesFor(target, sx.hits, sy.hits) };
}

// `corner` is the corner being dragged ("tl", "tr", "bl" or "br"); the opposite corner stays put when
// possible. The edges being moved stick to nearby lines the same way a dragged art does.
export function resizeLeafSmart(tree, id, wantW, wantH, snap = SNAP, corner = "br", ratio = DEFAULT_BOARD_RATIO) {
  const W = ratio;
  const list = leaves(tree);
  const boxes = boxMap(list, W);
  const me = boxes.get(id);
  if (!me || !(wantW > 0) || !(wantH > 0)) return { tree, guides: [] };
  const wanted = Math.sqrt((wantW * W * wantH) / area(me));
  const kMin = 0.05 / me.h, kMax = Math.min(W / me.w, H / me.h);
  let k = clamp(wanted, kMin, kMax);

  const left = corner.includes("l"), top = corner.includes("t");
  const anchorX = left ? me.x + me.w : me.x;   // the corner that stays put
  const anchorY = top ? me.y + me.h : me.y;
  const movingX = (kk) => (left ? anchorX - me.w * kk : anchorX + me.w * kk);   // the edge being dragged
  const movingY = (kk) => (top ? anchorY - me.h * kk : anchorY + me.h * kk);

  const others = [...boxes].filter(([i]) => i !== id).map(([, b]) => b);
  let best = null;
  for (const t of targetsOf(others, "x", W)) {
    const d = Math.abs(t.p - movingX(k));
    if (d <= snap && (!best || d < best.d)) best = { d, k: (left ? anchorX - t.p : t.p - anchorX) / me.w };
  }
  for (const t of targetsOf(others, "y", W)) {
    const d = Math.abs(t.p - movingY(k));
    if (d <= snap && (!best || d < best.d)) best = { d, k: (top ? anchorY - t.p : t.p - anchorY) / me.h };
  }
  if (best) k = clamp(best.k, kMin, kMax);

  const w = me.w * k, h = me.h * k;
  const target = inBoard(left ? anchorX - w : anchorX, top ? anchorY - h : anchorY, w, h, W);
  const result = makeRoom(boxes, id, target, W);
  if (!result) return { tree, guides: [] };
  const edgeX = left ? target.x : target.x + target.w, edgeY = top ? target.y : target.y + target.h;
  const hitsX = targetsOf(others, "x", W).filter((t) => Math.abs(t.p - edgeX) < 1e-6);
  const hitsY = targetsOf(others, "y", W).filter((t) => Math.abs(t.p - edgeY) < 1e-6);
  return { tree: build(list, result, W), guides: guidesFor(target, hitsX, hitsY) };
}

// Shows a layout made for a board of `oldRatio` on a board of `newRatio`, keeping every art's
// shape. Everything is scaled by the same amount so it still fits (it only shrinks, when the board
// gets narrower) and is centred. It is a pure view of the saved layout: the saved layout itself is
// never replaced by this result, so going back to the old window shape brings every art back.
export function refitTree(tree, oldRatio, newRatio) {
  if (!tree || oldRatio === newRatio) return tree;
  const scale = Math.min(1, newRatio / oldRatio);
  const scaleX = (oldRatio * scale) / newRatio;   // x and width are fractions of the board width
  const offX = (1 - scaleX) / 2, offY = (1 - scale) / 2;
  return chain(leaves(tree).map((leaf) => (leaf.r
    ? { ...leaf, r: [offX + leaf.r[0] * scaleX, offY + leaf.r[1] * scale, leaf.r[2] * scaleX, leaf.r[3] * scale] }
    : leaf)));
}

// Packs every art tightly onto the board from scratch (the "tidy" action).
export function tidyTree(arts, ratio = DEFAULT_BOARD_RATIO) {
  const W = ratio;
  const aspects = aspectMap(arts);
  const list = arts.map((a) => ({ id: a._id, a: aspects.get(a._id) }));
  const packed = list.length ? pack(list, W) : null;
  return packed ? build(list, packed, W) : null;
}

// Rebuilds a layout from whatever was saved in storage, dropping anything malformed.
export function parseTree(raw) {
  if (!raw || typeof raw !== "object") return null;
  const seen = new Set();
  const list = [];
  for (const n of leaves(raw)) {
    if (typeof n.id !== "string" || seen.has(n.id)) continue;
    seen.add(n.id);
    const ok = Array.isArray(n.r) && n.r.length === 4 && n.r.every(Number.isFinite);
    list.push({ id: n.id, a: n.a > 0 ? n.a : 1, r: ok ? n.r : undefined });
  }
  return chain(list);
}