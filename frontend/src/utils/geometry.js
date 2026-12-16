// Small shapes shared by every layout (free, grid, sorted, collage) and the view maths.
// A box is { x, y, w, h }.

export const EPS = 1e-7;

// The four resize corners, clockwise from top-left: each can resize the art. One home for the
// vocabulary shared by the overlay layer (which draws them) and the board (which iterates them).
export const CORNERS = ["tl", "tr", "bl", "br"];

export const clamp = (v, lo, hi) => {
  // NaN would make every downstream number NaN and the board would disappear; the lower bound is the
  // only sane value to fall back to. ±Infinity is clamped the usual way.
  const n = Number.isNaN(v) ? lo : v;
  return Math.min(Math.max(n, lo), hi);
};

export const overlaps = (p, q) =>
  p.x < q.x + q.w - EPS && q.x < p.x + p.w - EPS && p.y < q.y + q.h - EPS && q.y < p.y + p.h - EPS;

// The free rectangles left over once `used` is taken out of each of them.
//
// The four strips keep the full width or height of `f`, so a left strip and a top strip do overlap at
// the corner; the second pass keeps only the pieces that are not covered by another one (and the
// first of two identical pieces).
//
// The pieces that come in are already free of covers (that is this function's own output), so only
// the new strips can newly cover something or be covered: comparing them with everything is enough,
// and the pairs of untouched pieces don't have to be looked at again. That turns the old
// compare-every-pair pass - half of the collage's time at 100 arts - into a much smaller one.
// Scratch buffers for carve's coverage pass, grown on demand and reused across calls: carve is
// called in long sequential runs (every placement of every pack attempt) and never re-entrantly,
// so per-call typed-array allocation was pure garbage churn. Only the first n entries are live.
let _px = null, _py = null, _pr = null, _pb = null, _isFresh = null, _alive = null;
function carveScratch(n) {
  if (!_px || _px.length < n) {
    _px = new Float64Array(n); _py = new Float64Array(n); _pr = new Float64Array(n); _pb = new Float64Array(n);
    _isFresh = new Uint8Array(n); _alive = new Uint8Array(n);
  }
  return [_px, _py, _pr, _pb, _isFresh, _alive];
}

export function carve(free, used) {
  const out = [];
  const fresh = [];                        // indices in `out` of the pieces this call created
  for (const f of free) {
    if (!overlaps(f, used)) { out.push(f); continue; }
    if (used.x > f.x) { out.push({ x: f.x, y: f.y, w: used.x - f.x, h: f.h }); fresh.push(out.length - 1); }
    if (used.x + used.w < f.x + f.w) { out.push({ x: used.x + used.w, y: f.y, w: f.x + f.w - used.x - used.w, h: f.h }); fresh.push(out.length - 1); }
    if (used.y > f.y) { out.push({ x: f.x, y: f.y, w: f.w, h: used.y - f.y }); fresh.push(out.length - 1); }
    if (used.y + used.h < f.y + f.h) { out.push({ x: f.x, y: used.y + used.h, w: f.w, h: f.y + f.h - used.y - used.h }); fresh.push(out.length - 1); }
  }
  const n = out.length;
  if (n < 2 || !fresh.length) return out;   // nothing new, so nothing can be newly covered

  const [px, py, pr, pb, isFresh, alive] = carveScratch(n);
  for (let i = 0; i < n; i++) {
    const b = out[i];
    px[i] = b.x; py[i] = b.y; pr[i] = b.x + b.w; pb[i] = b.y + b.h;
  }
  isFresh.fill(0, 0, n);
  for (const k of fresh) isFresh[k] = 1;

  alive.fill(1, 0, n);
  let removed = 0;
  for (let i = 0; i < n; i++) {
    const xi = px[i], yi = py[i], ri = pr[i], bi = pb[i];
    // a new piece can be covered by anything, an untouched piece only by a new one
    const count = isFresh[i] ? n : fresh.length;
    for (let k = 0; k < count; k++) {
      const j = isFresh[i] ? k : fresh[k];
      if (j === i) continue;
      // i inside j (with tolerance): the only way i can go
      if (xi < px[j] - EPS || yi < py[j] - EPS || ri > pr[j] + EPS || bi > pb[j] + EPS) continue;
      // i survives when j is inside i as well and j comes later: the first of two equal pieces stays
      if (px[j] >= xi - EPS && py[j] >= yi - EPS && pr[j] <= ri + EPS && pb[j] <= bi + EPS && j > i) continue;
      alive[i] = 0; removed++;
      break;
    }
  }
  if (!removed) return out;
  return out.filter((_, i) => alive[i]);
}
