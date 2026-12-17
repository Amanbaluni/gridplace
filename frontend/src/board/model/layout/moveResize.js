// Dragging and resizing one art in the free layout. Every other art is locked: it never moves
// or resizes, whatever the gesture. A drag resolves in priority order (see moveLeafSmart): a
// valid snap at full size, else the asked footprint itself when free, else the closest smaller
// space in the zone at its exact maximal fit, else invalid (red ghost, drop reverts). A resize
// clamps at the first obstacle or board edge instead of pushing anything out of the way.

import { clamp, overlaps } from "../../../utils/geometry.js";
import { findShrunkSpot, minScaleFor } from "./packing.js";
import { SNAP, guidesFor, targetsOf } from "./snap.js";
import { DEFAULT_BOARD_RATIO, H, boxMap, build, inBoard, leaves } from "./trees.js";

// `band` (from refitBand) is where the saved layout is shown on this board, as viewport
// fractions. When given, the handled art stays inside it, so the commit back into home
// coordinates can never land outside the home board.
const bandBox = (band, W) => (band ? { x0: band.offX * W, x1: (band.offX + band.scaleX) * W, y0: band.offY, y1: band.offY + band.scale } : null);
const clampToBand = (target, band) => {
  if (!band) return target;
  const w = Math.min(target.w, band.x1 - band.x0), h = Math.min(target.h, band.y1 - band.y0);
  return { x: clamp(target.x, band.x0, band.x1 - w), y: clamp(target.y, band.y0, band.y1 - h), w, h };
};
const boundsOf = (band, W) => band ?? { x0: 0, y0: 0, x1: W, y1: H };

// The old per-frame preview budget / nearby-radius options are gone (the snap parameter is now
// the one shared zone for both snap validity and the space search); accepted and ignored.
const sameBox = (a, b) => a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
// Overlap means penetration beyond the engine EPS (geometry.overlaps): packed layouts carry
// EPS-deep dust overlaps between neighbours, and a strict test would reject even the current
// footprint at some corners — resize from those corners must still work.

// Guide lines for a landed rect: the outer-edge lines its left/right (or top/bottom) edges sit
// exactly on. Drag guides use edges only (no middles, per the drag snap rules).
function edgeGuides(rect, xTargets, yTargets) {
  const onLine = (targets, edges) => targets.filter((t) => edges.some((e) => Math.abs(t.p - e) < 1e-6));
  return guidesFor(rect, onLine(xTargets, [rect.x, rect.x + rect.w]), onLine(yTargets, [rect.y, rect.y + rect.h]));
}

// point = where the CENTRE of the dragged art should go, as fractions of the board.
// `snap` is the one small zone (board heights, ~14 screen px from Board): both the snap search
// and the smaller-space search look only within it of the asked footprint. Resolution order:
//   1. a valid snap at full size — corner-to-intersection (perpendicular outer edges, board
//      edges/corners included) and single-edge candidates compete on shift distance alone
//      (closest alignment to the asked footprint wins, no class priority); the snapped
//      footprint must be completely free at the current size;
//   2. the asked footprint itself, when free (ghost follows the art exactly);
//   3. the closest smaller space in the zone (the art's home rect excluded from the search),
//      at its exact maximal fit down to the minimum size;
//   4. otherwise invalid: base tree back, `rect` = asked footprint (red ghost on the art).
// Returns the new tree (only the dragged leaf changed), edge guide lines, and `valid`;
// `rect` is a W-unit box, like every model box.
export function moveLeafSmart(tree, id, point, snap = SNAP, ratio = DEFAULT_BOARD_RATIO, band = null, opts = null) {
  void opts;
  const W = ratio;
  if (!Number.isFinite(point?.u) || !Number.isFinite(point?.v)) return { tree, guides: [], valid: false, rect: null };
  const list = leaves(tree);
  const boxes = boxMap(list, W);
  const me = boxes.get(id);
  if (!me) return { tree, guides: [], valid: false, rect: null };
  const others = [...boxes].filter(([i]) => i !== id).map(([, b]) => b);
  const bb = bandBox(band, W);
  const b = boundsOf(bb, W);
  const zone = Number.isFinite(snap) ? Math.max(0, snap) : SNAP;
  const asked = clampToBand(inBoard(
    clamp(point.u * W - me.w / 2, 0, W - me.w),
    clamp(point.v * H - me.h / 2, 0, H - me.h),
    me.w, me.h, W,
  ), bb);
  // Snap candidates shift the asked rect by at most `zone`, so only obstacles within that
  // expanded footprint can ever be hit — checking the rest per candidate is wasted work.
  const nearOthers = others.filter((o) => o.x < asked.x + me.w + zone && o.x + o.w > asked.x - zone
    && o.y < asked.y + me.h + zone && o.y + o.h > asked.y - zone);
  const freeAt = (r) => r.x >= b.x0 - 1e-9 && r.y >= b.y0 - 1e-9 && r.x + r.w <= b.x1 + 1e-9 && r.y + r.h <= b.y1 + 1e-9
    && !nearOthers.some((o) => overlaps(r, o));

  // Outer-edge lines (bounds included), in guidesFor target shape.
  const xTargets = [
    { p: b.x0, lo: b.y0, hi: b.y1 }, { p: b.x1, lo: b.y0, hi: b.y1 },
    ...others.flatMap((o) => [{ p: o.x, lo: o.y, hi: o.y + o.h }, { p: o.x + o.w, lo: o.y, hi: o.y + o.h }]),
  ];
  const yTargets = [
    { p: b.y0, lo: b.x0, hi: b.x1 }, { p: b.y1, lo: b.x0, hi: b.x1 },
    ...others.flatMap((o) => [{ p: o.y, lo: o.x, hi: o.x + o.w }, { p: o.y + o.h, lo: o.x, hi: o.x + o.w }]),
  ];
  const vAll = [...new Set(xTargets.map((t) => t.p))];
  const hAll = [...new Set(yTargets.map((t) => t.p))];

  // All snap candidates (intersection and edge alike) compete on shift distance alone: the
  // closest alignment to the asked footprint wins. prioritising intersections made the ghost
  // stick to a farther upper edge until it left the zone, even when a lower edge was nearer.
  let snapBest = null;   // {rect, d}
  const consider = (rect) => {
    const dx = rect.x - asked.x, dy = rect.y - asked.y;
    if (Math.abs(dx) > zone || Math.abs(dy) > zone || !freeAt(rect)) return;
    const d = Math.hypot(dx, dy);
    if (!snapBest || d < snapBest.d) snapBest = { rect, d };
  };
  // 1a. Corner-to-intersection: a dragged corner lands on a crossing of perpendicular edges.
  // Lines are filtered per corner (within the zone of that corner), so a huge art does not
  // turn this into an all-pairs line crossing search.
  for (const [cx, cy] of [[asked.x, asked.y], [asked.x + me.w, asked.y], [asked.x, asked.y + me.h], [asked.x + me.w, asked.y + me.h]]) {
    const ox = cx - asked.x, oy = cy - asked.y;
    for (const v of vAll) {
      if (Math.abs(v - cx) > zone) continue;
      for (const h of hAll) {
        if (Math.abs(h - cy) > zone) continue;
        consider({ x: v - ox, y: h - oy, w: me.w, h: me.h });
      }
    }
  }
  // 1b. Single-edge snaps: lines within the zone of the corresponding dragged edge.
  for (const v of vAll) {
    if (Math.abs(v - asked.x) <= zone) consider({ x: v, y: asked.y, w: me.w, h: me.h });
    if (Math.abs(v - (asked.x + me.w)) <= zone) consider({ x: v - me.w, y: asked.y, w: me.w, h: me.h });
  }
  for (const h of hAll) {
    if (Math.abs(h - asked.y) <= zone) consider({ x: asked.x, y: h, w: me.w, h: me.h });
    if (Math.abs(h - (asked.y + me.h)) <= zone) consider({ x: asked.x, y: h - me.h, w: me.w, h: me.h });
  }

  let rect = null;
  if (snapBest) rect = snapBest.rect;                                  // step 1: valid snap
  else if (freeAt(asked)) rect = asked;                                // step 2: ghost on the art
  else {
    const spot = findShrunkSpot([...others, me], asked, W, { minScale: minScaleFor(me.h), zone, bounds: b });
    if (!spot) return { tree, guides: [], valid: false, rect: asked }; // step 4: red
    rect = { x: spot.x, y: spot.y, w: spot.w, h: spot.h };             // step 3: closest smaller space, exact fit
  }
  const guides = edgeGuides(rect, xTargets, yTargets);
  if (sameBox(rect, me)) return { tree, guides, valid: true, rect };
  boxes.set(id, rect);
  return { tree: build(list, boxes, W), guides, valid: true, rect };
}

// `corner` is the corner being dragged ("tl", "tr", "bl" or "br"); the opposite corner stays
// put. The art grows/shrinks uniformly (aspect kept) until the requested size, a snap line,
// the first obstacle or the board/band edge — whichever limits it first — and never past the
// minimum size. Other arts are untouched. `valid` is false only for degenerate input.
export function resizeLeafSmart(tree, id, wantW, wantH, snap = SNAP, corner = "br", ratio = DEFAULT_BOARD_RATIO, band = null, opts = null) {
  void opts;
  const W = ratio;
  const list = leaves(tree);
  const boxes = boxMap(list, W);
  const me = boxes.get(id);
  if (!me || !(wantW > 0) || !(wantH > 0)) return { tree, guides: [], valid: false, rect: null };
  const wanted = Math.sqrt((wantW * W * wantH) / (me.w * me.h));
  const kMin = minScaleFor(me.h);
  const bb = bandBox(band, W);
  const kMax = Math.min(W / me.w, H / me.h, ...(bb ? [(bb.x1 - bb.x0) / me.w, (bb.y1 - bb.y0) / me.h] : []));
  let k = clamp(wanted, kMin, kMax);

  const left = corner.includes("l"), top = corner.includes("t");
  const anchorX = left ? me.x + me.w : me.x;   // the corner that stays put
  const anchorY = top ? me.y + me.h : me.y;
  const rectAt = (kk) => {
    const w = me.w * kk, h = me.h * kk;
    return { x: left ? anchorX - w : anchorX, y: top ? anchorY - h : anchorY, w, h };
  };

  const others = [...boxes].filter(([i]) => i !== id).map(([, b]) => b);
  const xTargets = targetsOf(others, "x", W), yTargets = targetsOf(others, "y", W);
  let best = null;
  for (const t of xTargets) {
    const d = Math.abs(t.p - (left ? anchorX - me.w * k : anchorX + me.w * k));
    if (d <= snap && (!best || d < best.d)) best = { d, k: (left ? anchorX - t.p : t.p - anchorX) / me.w };
  }
  for (const t of yTargets) {
    const d = Math.abs(t.p - (top ? anchorY - me.h * k : anchorY + me.h * k));
    if (d <= snap && (!best || d < best.d)) best = { d, k: (top ? anchorY - t.p : t.p - anchorY) / me.h };
  }
  if (best) k = clamp(best.k, kMin, kMax);

  // Clamp to the largest size that fits: rects grow nested from the anchored corner, so
  // feasibility is monotone in k and bisection finds the limit (first obstacle or edge).
  const b = boundsOf(bb, W);
  const feasible = (kk) => {
    const r = rectAt(kk);
    if (r.x < b.x0 - 1e-9 || r.y < b.y0 - 1e-9 || r.x + r.w > b.x1 + 1e-9 || r.y + r.h > b.y1 + 1e-9) return false;
    return !others.some((o) => overlaps(r, o));
  };
  if (!feasible(k)) {
    if (!feasible(kMin)) return { tree, guides: [], valid: false, rect: me };
    let lo = kMin, hi = k;
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) / 2;
      if (feasible(mid)) lo = mid; else hi = mid;
    }
    k = lo;
  }

  const rect = rectAt(k);
  const edgeX = left ? rect.x : rect.x + rect.w, edgeY = top ? rect.y : rect.y + rect.h;
  const hitsX = xTargets.filter((t) => Math.abs(t.p - edgeX) < 1e-6);
  const hitsY = yTargets.filter((t) => Math.abs(t.p - edgeY) < 1e-6);
  const guides = guidesFor(rect, hitsX, hitsY);
  if (sameBox(rect, me)) return { tree, guides, valid: true, rect };
  boxes.set(id, rect);
  return { tree: build(list, boxes, W), guides, valid: true, rect };
}
