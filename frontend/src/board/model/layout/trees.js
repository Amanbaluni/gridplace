// The tree shapes every free-layout operation works with, and the small conversions between a
// saved tree (a chain of leaves) and the boxes the algorithms move around. Pure maths: no DOM.

import { clamp } from "../../../utils/geometry.js";

export const DEFAULT_BOARD_RATIO = 16 / 9;
// All layout maths works in units where the board's height is 1 and its width is `ratio`. The ratio is
// passed in by the caller (never kept in module state), so two boards can be laid out in the same
// session and a window resize can never let a stale shape leak into a calculation.
export const H = 1;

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
export function leaves(tree) {
  const out = [], stack = tree ? [tree] : [];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    if (n.id !== undefined) out.push(n);
    else stack.push(n.b, n.a);
  }
  return out;
}

export const chain = (list) =>
  list.reduceRight((rest, leaf) => (rest ? { dir: "h", f: 0.5, a: leaf, b: rest } : leaf), null);

export const computeRects = (tree) =>
  new Map(leaves(tree).filter((l) => l.r).map((l) => [l.id, { x: l.r[0], y: l.r[1], w: l.r[2], h: l.r[3] }]));

// ---------- geometry (all in W x H units) ----------
export const area = (r) => r.w * r.h;
export const toBox = (l, W) => ({ x: l.r[0] * W, y: l.r[1], w: l.r[2] * W, h: l.r[3] });
export const toLeaf = (l, b, W) => ({ id: l.id, a: l.a, r: [b.x / W, b.y, b.w / W, b.h] });
export const inBoard = (x, y, w, h, W) => ({ x: clamp(x, 0, W - w), y: clamp(y, 0, H - h), w, h });
export const scaled = (b, k, W) => inBoard(b.x + (b.w * (1 - k)) / 2, b.y + (b.h * (1 - k)) / 2, b.w * k, b.h * k, W);

export const build = (list, boxes, W) => chain(list.map((l) => toLeaf(l, boxes.get(l.id), W)));
export const boxMap = (list, W) => new Map(list.map((l) => [l.id, toBox(l, W)]));
