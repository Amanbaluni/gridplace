// Smart snapping: the lines a dragged or resized art can stick to, and the guide lines drawn for
// the ones it did stick to. Pure geometry in W x H units.

import { H } from "./trees.js";

const SNAP = 0.02;                   // a dragged art sticks to edges this close (fraction of height)

// Lines an art can line up with on one axis: the board's edges and middle, and the left / right /
// middle of every other art. `lo`..`hi` is how far the line reaches along the other axis.
export function targetsOf(others, axis, W) {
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
export function snapAxis(pos, size, targets, thr) {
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
export function guidesFor(box, xHits, yHits) {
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

export { SNAP };
