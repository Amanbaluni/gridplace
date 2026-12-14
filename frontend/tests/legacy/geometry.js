// Test-only snapshot of src/utils/geometry.js as it was at the start of the rework (phase 0).
// The app never imports anything from tests/legacy: it exists so tests/equivalence.mjs can prove
// that optimising the real layout engine does not change a single rectangle. Do not edit this copy
// to follow app changes; if layout behaviour is meant to change, that needs an ADR and a new fixture.

// Small shapes shared by every layout (free, grid, sorted, collage) and the view maths.
// A box is { x, y, w, h }.

export const EPS = 1e-7;

export const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

export const overlaps = (p, q) =>
  p.x < q.x + q.w - EPS && q.x < p.x + p.w - EPS && p.y < q.y + q.h - EPS && q.y < p.y + p.h - EPS;

// The free rectangles left over once `used` is taken out of each of them.
export function carve(free, used) {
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
