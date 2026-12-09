// Collage layout engine. Every art has its own size and shape. No overlaps, no stretching.
// Rule for every change: touch as little as possible.
//   1. arts that aren't in the way don't move
//   2. an art that is in the way shifts to the nearest free spot, same size
//   3. if there is no spot, it may push SMALLER arts out of the way, same size
//   4. only then does that one art shrink
//   5. only if even that fails (board full) does everything else shrink a little
// A leaf is { id, a: width/height, r: [x, y, w, h] }.

export const DEFAULT_BOARD_RATIO = 16 / 9;
// width / height of the board. It follows the browser window, so call setBoardRatio when it changes.
export let BOARD_RATIO = DEFAULT_BOARD_RATIO;
let W = BOARD_RATIO;                 // work in units where the height is 1 and the width is W
const H = 1;

export function setBoardRatio(ratio) {
  BOARD_RATIO = ratio;
  W = ratio;
}
const EPS = 1e-7;
const SNAP = 0.02;                   // a dragged art sticks to edges this close (fraction of height)
const MIN_OWN_SHRINK = 0.6;          // one art shrinks at most this far before everyone helps

export const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
export const aspectMap = (arts) => new Map(arts.map((a) => [a._id, a.width / a.height]));

// Tiles are placed in percentages of the board, so nothing needs measuring.
export function rectStyle({ x, y, w, h }) {
  return { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` };
}

export function fitRect(r, aspect) {
  const w = Math.min(r.w, (r.h * aspect) / BOARD_RATIO);
  const h = (w * BOARD_RATIO) / aspect;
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

export const leafIds = (tree) => leaves(tree).map((l) => l.id);
export const computeRects = (tree) =>
  new Map(leaves(tree).filter((l) => l.r).map((l) => [l.id, { x: l.r[0], y: l.r[1], w: l.r[2], h: l.r[3] }]));

// ---------- geometry (all in W x H units) ----------
const overlaps = (p, q) =>
  p.x < q.x + q.w - EPS && q.x < p.x + p.w - EPS && p.y < q.y + q.h - EPS && q.y < p.y + p.h - EPS;
const area = (r) => r.w * r.h;
const toBox = (l) => ({ x: l.r[0] * W, y: l.r[1], w: l.r[2] * W, h: l.r[3] });
const toLeaf = (l, b) => ({ id: l.id, a: l.a, r: [b.x / W, b.y, b.w / W, b.h] });
const inBoard = (x, y, w, h) => ({ x: clamp(x, 0, W - w), y: clamp(y, 0, H - h), w, h });
const scaled = (b, k) => inBoard(b.x + (b.w * (1 - k)) / 2, b.y + (b.h * (1 - k)) / 2, b.w * k, b.h * k);

// Positions worth trying: where it already is, the board edges, and flush against other arts.
// Returns the cheapest allowed one. `cost` returns Infinity for "not allowed".
function bestSpot(want, boxes, cost) {
  const { w, h } = want;
  if (w > W + EPS || h > H + EPS) return null;
  const xs = new Set([clamp(want.x, 0, W - w), 0, W - w]);
  const ys = new Set([clamp(want.y, 0, H - h), 0, H - h]);
  for (const o of boxes) {
    for (const x of [o.x + o.w, o.x - w]) if (x >= -EPS && x <= W - w + EPS) xs.add(x);
    for (const y of [o.y + o.h, o.y - h]) if (y >= -EPS && y <= H - h + EPS) ys.add(y);
  }
  let best = null, bestCost = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const dist = Math.hypot(x - want.x, y - want.y);
      if (dist >= bestCost) continue;            // can't win, skip the overlap check
      const spot = { x, y, w, h };
      const c = cost(spot, dist);
      if (c < bestCost) { bestCost = c; best = spot; }
    }
  }
  return best;
}

const freeSpot = (want, obstacles) =>
  bestSpot(want, obstacles, (s, d) => (obstacles.some((o) => overlaps(s, o)) ? Infinity : d));

// Find homes for the arts in `queue`. `settled` are arts that currently stay put.
// `locked` ids may never be pushed. Returns Map(id -> box), or null if it can't be done.
function settle(settled, queue, locked) {
  const boxes = new Map(settled);
  const waiting = [...queue];
  while (waiting.length) {
    waiting.sort((p, q) => area(q[1]) - area(p[1]));
    const [id, want] = waiting.shift();
    const others = [...boxes.values()];

    // same size, free space
    let spot = freeSpot(want, others);

    // same size, pushing smaller arts (fewest and nearest wins)
    if (!spot) {
      spot = bestSpot(want, others, (s, dist) => {
        let pushed = 0;
        for (const [other, o] of boxes) {
          if (!overlaps(s, o)) continue;
          if (locked.has(other) || area(o) >= area(want) - EPS) return Infinity;
          pushed++;
        }
        return pushed * 10 + dist;
      });
      if (spot) {
        for (const [other, o] of [...boxes]) {
          if (overlaps(spot, o)) { boxes.delete(other); waiting.push([other, o]); }
        }
      }
    }

    // shrink just this one
    for (let k = 0.95; !spot && k >= MIN_OWN_SHRINK; k -= 0.05) spot = freeSpot(scaled(want, k), others);

    if (!spot) return null;
    boxes.set(id, spot);
    locked.add(id);              // placed once, never pushed again (so this always ends)
  }
  return boxes;
}

// Put `fixed` (the art the user is handling) where asked and move only what it hits.
function makeRoom(boxes, id, target) {
  for (let round = 0, k = 1; round < 40; round++, k *= 0.95) {
    const settled = new Map(), queue = [];
    for (const [other, box] of boxes) {
      if (other === id) continue;
      const b = k === 1 ? box : scaled(box, k);
      if (overlaps(b, target)) queue.push([other, b]);
      else settled.set(other, b);
    }
    settled.set(id, target);
    const result = settle(settled, queue, new Set([id]));
    if (result) return result;
  }
  return null;
}

// Add one new art without disturbing the others unless there is no room.
function insert(boxes, id, aspect) {
  const areas = [...boxes.values()].map(area).sort((p, q) => p - q);
  const typical = areas.length ? areas[Math.floor(areas.length / 2)] : (W * H) / 4;
  const sized = (s) => {
    const k = Math.min(1, W / Math.sqrt(s * aspect), H / Math.sqrt(s / aspect));
    return { x: 0, y: 0, w: Math.sqrt(s * aspect) * k, h: Math.sqrt(s / aspect) * k };
  };

  for (let round = 0, k = 1; round < 60; round++, k *= 0.93) {
    const current = new Map([...boxes].map(([i, b]) => [i, k === 1 ? b : scaled(b, k)]));
    // an existing gap: only the newcomer adapts to it
    for (let s = 1; s >= 0.6; s -= 0.1) {
      const spot = freeSpot(sized(typical * k * k * s), [...current.values()]);
      if (spot) return current.set(id, spot);
    }
    // shuffle a few smaller arts to open a gap
    const result = settle(current, [[id, sized(typical * k * k)]], new Set());
    if (result) return result;
  }
  return null;
}

// ---------- first-time packing (only used when there is no arrangement to preserve) ----------
function carve(free, used) {
  const out = [];
  for (const f of free) {
    if (!overlaps(f, used)) { out.push(f); continue; }
    if (used.x > f.x) out.push({ ...f, w: used.x - f.x });
    if (used.x + used.w < f.x + f.w) out.push({ ...f, x: used.x + used.w, w: f.x + f.w - used.x - used.w });
    if (used.y > f.y) out.push({ ...f, h: used.y - f.y });
    if (used.y + used.h < f.y + f.h) out.push({ ...f, y: used.y + used.h, h: f.y + f.h - used.y - used.h });
  }
  const inside = (p, q) =>
    p.x >= q.x - EPS && p.y >= q.y - EPS && p.x + p.w <= q.x + q.w + EPS && p.y + p.h <= q.y + q.h + EPS;
  return out.filter((p, i) => !out.some((q, j) => i !== j && inside(p, q) && (!inside(q, p) || j < i)));
}

function tryPack(items, k) {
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

function grow(placed) {
  const all = [...placed.values()];
  for (const step of [1.12, 1.06, 1.03, 1.01, 1.003]) {
    let changed = true;
    for (let round = 0; changed && round < 6; round++) {
      changed = false;
      for (const r of [...all].sort((p, q) => area(p) - area(q))) {
        const w = r.w * step, h = r.h * step, dw = w - r.w, dh = h - r.h;
        if (w > W || h > H) continue;
        for (const [ox, oy] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
          const n = inBoard(r.x - dw * ox, r.y - dh * oy, w, h);
          if (all.some((q) => q !== r && overlaps(n, q))) continue;
          Object.assign(r, n);
          changed = true;
          break;
        }
      }
    }
  }
}

function pack(list) {
  let lo = 0, hi = W * H, best = null;
  for (let i = 0; i < 20; i++) {
    const k = (lo + hi) / 2;
    const result = tryPack(list, k);
    if (result) { lo = k; best = result; } else hi = k;
  }
  if (best) grow(best);
  return best;
}

// ---------- public operations ----------
const build = (list, boxes) => chain(list.map((l) => toLeaf(l, boxes.get(l.id))));
const boxMap = (list) => new Map(list.map((l) => [l.id, toBox(l)]));

export function reconcile(tree, arts) {
  const aspects = aspectMap(arts);
  const old = leaves(tree);
  const list = old.filter((l) => l.r && aspects.has(l.id));
  const present = new Set(list.map((l) => l.id));
  const fresh = arts.filter((a) => !present.has(a._id)).map((a) => ({ id: a._id, a: aspects.get(a._id) }));
  if (!fresh.length && list.length === old.length) return tree;
  if (!list.length) {
    const packed = fresh.length ? pack(fresh) : null;
    return packed ? build(fresh, packed) : null;
  }

  // deleted arts just leave their space free; new ones are added one at a time
  let boxes = boxMap(list);
  const all = [...list];
  for (const leaf of fresh) {
    const next = insert(boxes, leaf.id, leaf.a);
    if (!next) {
      // no room even after shrinking: lay everything out again rather than leave the art invisible
      const everyone = arts.map((a) => ({ id: a._id, a: aspects.get(a._id) }));
      const packed = pack(everyone);
      return packed ? build(everyone, packed) : tree;
    }
    boxes = next;
    all.push(leaf);
  }
  return build(all, boxes);
}

export const removeLeaf = (tree, id) => chain(leaves(tree).filter((l) => l.id !== id));

// pull a coordinate onto a nearby edge so arts sit flush
function snap(pos, size, edges) {
  let best = pos, dist = SNAP;
  for (const e of edges) {
    for (const p of [e, e - size]) {
      if (Math.abs(p - pos) < dist) { best = p; dist = Math.abs(p - pos); }
    }
  }
  return best;
}

// point = where the CENTRE of the dragged art should go, as fractions of the board
export function moveLeaf(tree, id, point) {
  if (!Number.isFinite(point.u) || !Number.isFinite(point.v)) return tree;
  const list = leaves(tree);
  const boxes = boxMap(list);
  const me = boxes.get(id);
  if (!me) return tree;
  const others = [...boxes].filter(([i]) => i !== id).map(([, b]) => b);
  const x = snap(point.u * W - me.w / 2, me.w, [0, W, ...others.flatMap((o) => [o.x, o.x + o.w])]);
  const y = snap(point.v * H - me.h / 2, me.h, [0, H, ...others.flatMap((o) => [o.y, o.y + o.h])]);
  const result = makeRoom(boxes, id, inBoard(x, y, me.w, me.h));
  return result ? build(list, result) : tree;
}

export function resizeLeaf(tree, id, wantW, wantH) {
  const list = leaves(tree);
  const boxes = boxMap(list);
  const me = boxes.get(id);
  if (!me || !(wantW > 0) || !(wantH > 0)) return tree;
  const wanted = Math.sqrt((wantW * W * wantH) / area(me));
  const k = clamp(wanted, 0.05 / me.h, Math.min(W / me.w, H / me.h));
  // the handle is bottom-right, so the top-left corner stays put when possible
  const result = makeRoom(boxes, id, inBoard(me.x, me.y, me.w * k, me.h * k));
  return result ? build(list, result) : tree;
}

// Converts a layout made for a board of `oldRatio` to one for `newRatio`, keeping every art's
// shape. Everything is scaled by the same amount so it still fits: it only shrinks (when the
// board gets narrower), and the extra space on a wider board is left free.
export function refitTree(tree, oldRatio, newRatio) {
  if (!tree || oldRatio === newRatio) return tree;
  const scale = Math.min(1, newRatio / oldRatio);
  const scaleX = (oldRatio * scale) / newRatio;   // x and width are fractions of the board width
  return chain(leaves(tree).map((leaf) => (leaf.r
    ? { ...leaf, r: [leaf.r[0] * scaleX, leaf.r[1] * scale, leaf.r[2] * scaleX, leaf.r[3] * scale] }
    : leaf)));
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