// Dragging and resizing one art in the free layout. Every other art is locked: it never moves
// or resizes, whatever the gesture. A drag resolves in priority order (see moveLeafSmart): a
// valid snap at full size, else the asked footprint itself when free, else the closest smaller
// space in the zone at its exact maximal fit, else invalid (red ghost, drop reverts). A resize
// clamps at the first obstacle or board edge instead of pushing anything out of the way.
//
// `prepareMove` / `prepareResize` build the gesture-invariant state once (leaf list, boxes of
// the locked neighbours, snap target lines, band bounds, resize fit limit); pointer gestures
// call `step` per frame for just the handled rect, and `treeFor` only on drop. The exported
// `moveLeafSmart` / `resizeLeafSmart` are the one-shot wrappers over the same context, used by
// keyboard grab, tests and the benchmark.

import { EPS, clamp, overlaps } from "../../../utils/geometry.js";
import { findShrunkSpot, minScaleFor } from "./packing.js";
import { SNAP, guidesFor, targetsOf } from "./snap.js";
import { DEFAULT_BOARD_RATIO, H, build, boxMap, inBoard, leaves } from "./trees.js";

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

// The locked neighbour boxes, in leaf order, plus the box of the handled art.
function splitBoxes(tree, id, W) {
  const list = leaves(tree);
  const boxes = boxMap(list, W);
  const me = boxes.get(id);
  if (!me) return null;
  const others = [];
  for (const [i, box] of boxes) if (i !== id) others.push(box);
  return { list, boxes, me, others };
}

// ---------------------------------------------------------------------------
// Move
// ---------------------------------------------------------------------------

// Build the invariant part of a drag once. `ratio` is the board width in viewport-height
// units; `band` is the shown-layout band from refitBand (or null). The returned context has
// `step(point, snap)` → `{ rect, guides, valid }` (no tree built per frame) and
// `treeFor(rect)` → the updated layout tree (base tree when the rect did not change).
export function prepareMove(tree, id, ratio = DEFAULT_BOARD_RATIO, band = null) {
  const W = ratio;
  const parts = splitBoxes(tree, id, W);
  if (!parts) return null;
  const { list, boxes, me, others } = parts;
  const bb = bandBox(band, W);
  const b = boundsOf(bb, W);
  // Outer-edge lines (bounds included), in guidesFor target shape. Built once: they do not
  // depend on the pointer. Order is preserved for the snap tie-break (first closest wins).
  const xTargets = [
    { p: b.x0, lo: b.y0, hi: b.y1 }, { p: b.x1, lo: b.y0, hi: b.y1 },
  ];
  const yTargets = [
    { p: b.y0, lo: b.x0, hi: b.x1 }, { p: b.y1, lo: b.x0, hi: b.x1 },
  ];
  for (const o of others) {
    xTargets.push({ p: o.x, lo: o.y, hi: o.y + o.h }, { p: o.x + o.w, lo: o.y, hi: o.y + o.h });
    yTargets.push({ p: o.y, lo: o.x, hi: o.x + o.w }, { p: o.y + o.h, lo: o.x, hi: o.x + o.w });
  }
  const vAll = [...new Set(xTargets.map((t) => t.p))];
  const hAll = [...new Set(yTargets.map((t) => t.p))];
  const obstacles = [...others, me];   // home rect excluded from step-3 recommendations
  const minScale = minScaleFor(me.h);
  let lastRect = null, lastTree = null;

  // point = where the CENTRE of the dragged art should go, as fractions of the board.
  // `snap` is the one small zone (board heights, ~14 screen px from Board): both the snap
  // search and the smaller-space search look only within it of the asked footprint.
  function step(point, snap = SNAP) {
    if (!Number.isFinite(point?.u) || !Number.isFinite(point?.v)) return { guides: [], valid: false, rect: null };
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
    const freeAt = (r) => {
      if (r.x < b.x0 - 1e-9 || r.y < b.y0 - 1e-9 || r.x + r.w > b.x1 + 1e-9 || r.y + r.h > b.y1 + 1e-9) return false;
      for (const o of nearOthers) if (overlaps(r, o)) return false;
      return true;
    };

    // All snap candidates (intersection and edge alike) compete on shift distance alone: the
    // closest alignment to the asked footprint wins.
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
      const spot = findShrunkSpot(obstacles, asked, W, { minScale, zone, bounds: b });
      if (!spot) return { guides: [], valid: false, rect: asked };       // step 4: red
      rect = { x: spot.x, y: spot.y, w: spot.w, h: spot.h };             // step 3: closest smaller space, exact fit
    }
    return { guides: edgeGuides(rect, xTargets, yTargets), valid: true, rect };
  }

  function treeFor(rect) {
    if (!rect || sameBox(rect, me)) return tree;
    if (lastRect && sameBox(rect, lastRect)) return lastTree;
    boxes.set(id, rect);
    const next = build(list, boxes, W);
    boxes.set(id, me);
    lastRect = { ...rect };
    lastTree = next;
    return next;
  }

  return { ratio: W, band, step, treeFor };
}

// point = where the CENTRE of the dragged art should go, as fractions of the board.
// One-shot wrapper over prepareMove; returns { tree, guides, valid, rect }.
export function moveLeafSmart(tree, id, point, snap = SNAP, ratio = DEFAULT_BOARD_RATIO, band = null, opts = null) {
  void opts;
  if (!Number.isFinite(point?.u) || !Number.isFinite(point?.v)) return { tree, guides: [], valid: false, rect: null };
  const ctx = prepareMove(tree, id, ratio, band);
  if (!ctx) return { tree, guides: [], valid: false, rect: null };
  const result = ctx.step(point, snap);
  return {
    tree: result.valid ? ctx.treeFor(result.rect) : tree,
    guides: result.guides,
    valid: result.valid,
    rect: result.rect,
  };
}

// ---------------------------------------------------------------------------
// Resize
// ---------------------------------------------------------------------------

// Largest uniform scale anchored at `anchorX`/`anchorY` that stays inside `bounds` and hits no
// other art. Rects grow nested from the anchored corner, so each obstacle starts blocking at
// max(kEnterX, kEnterY); the minimum over obstacles and bounds is the exact limit (no
// bisection). Thresholds mirror geometry.overlaps / the 1e-9 bounds tolerance.
function maxResizeScale(me, left, top, anchorX, anchorY, others, b) {
  let limit = Infinity;
  limit = Math.min(limit,
    left ? (anchorX - b.x0 + 1e-9) / me.w : (b.x1 - anchorX + 1e-9) / me.w,
    top ? (anchorY - b.y0 + 1e-9) / me.h : (b.y1 - anchorY + 1e-9) / me.h);
  for (const o of others) {
    let kx, ky;
    if (!left) {
      kx = anchorX < o.x + o.w - EPS ? (o.x - anchorX + EPS) / me.w : Infinity;
    } else {
      kx = o.x < anchorX - EPS ? (anchorX - (o.x + o.w) + EPS) / me.w : Infinity;
    }
    if (!top) {
      ky = anchorY < o.y + o.h - EPS ? (o.y - anchorY + EPS) / me.h : Infinity;
    } else {
      ky = o.y < anchorY - EPS ? (anchorY - (o.y + o.h) + EPS) / me.h : Infinity;
    }
    if (kx === Infinity || ky === Infinity) continue;
    const block = Math.max(kx, ky);
    if (block < limit) limit = block;
  }
  return limit;
}

// Build the invariant part of a resize once (anchored corner, locked neighbours, snap lines,
// exact fit limit). `step(wantW, wantH, snap)` returns `{ rect, guides, valid }`;
// `treeFor(rect)` builds the updated layout tree only on drop.
export function prepareResize(tree, id, corner = "br", ratio = DEFAULT_BOARD_RATIO, band = null) {
  const W = ratio;
  const parts = splitBoxes(tree, id, W);
  if (!parts) return null;
  const { list, boxes, me, others } = parts;
  const left = corner.includes("l"), top = corner.includes("t");
  const anchorX = left ? me.x + me.w : me.x;   // the corner that stays put
  const anchorY = top ? me.y + me.h : me.y;
  const kMin = minScaleFor(me.h);
  const bb = bandBox(band, W);
  const b = boundsOf(bb, W);
  const kMax = Math.min(W / me.w, H / me.h, ...(bb ? [(bb.x1 - bb.x0) / me.w, (bb.y1 - bb.y0) / me.h] : []));
  const xTargets = targetsOf(others, "x", W), yTargets = targetsOf(others, "y", W);
  const maxFit = maxResizeScale(me, left, top, anchorX, anchorY, others, b);
  const rectAt = (k) => {
    const w = me.w * k, h = me.h * k;
    return { x: left ? anchorX - w : anchorX, y: top ? anchorY - h : anchorY, w, h };
  };
  let lastRect = null, lastTree = null;

  function step(wantW, wantH, snap = SNAP) {
    if (!(wantW > 0) || !(wantH > 0)) return { guides: [], valid: false, rect: null };
    const wanted = Math.sqrt((wantW * W * wantH) / (me.w * me.h));
    let k = clamp(wanted, kMin, kMax);

    let best = null;
    const edgeXAt = (kk) => (left ? anchorX - me.w * kk : anchorX + me.w * kk);
    const edgeYAt = (kk) => (top ? anchorY - me.h * kk : anchorY + me.h * kk);
    for (const t of xTargets) {
      const d = Math.abs(t.p - edgeXAt(k));
      if (d <= snap && (!best || d < best.d)) best = { d, k: (left ? anchorX - t.p : t.p - anchorX) / me.w };
    }
    for (const t of yTargets) {
      const d = Math.abs(t.p - edgeYAt(k));
      if (d <= snap && (!best || d < best.d)) best = { d, k: (top ? anchorY - t.p : t.p - anchorY) / me.h };
    }
    if (best) k = clamp(best.k, kMin, kMax);
    if (!(maxFit >= kMin)) return { guides: [], valid: false, rect: me };
    if (k > maxFit) k = maxFit;

    const rect = rectAt(k);
    const edgeX = left ? rect.x : rect.x + rect.w, edgeY = top ? rect.y : rect.y + rect.h;
    const hitsX = xTargets.filter((t) => Math.abs(t.p - edgeX) < 1e-6);
    const hitsY = yTargets.filter((t) => Math.abs(t.p - edgeY) < 1e-6);
    return { guides: guidesFor(rect, hitsX, hitsY), valid: true, rect };
  }

  function treeFor(rect) {
    if (!rect || sameBox(rect, me)) return tree;
    if (lastRect && sameBox(rect, lastRect)) return lastTree;
    boxes.set(id, rect);
    const next = build(list, boxes, W);
    boxes.set(id, me);
    lastRect = { ...rect };
    lastTree = next;
    return next;
  }

  return { ratio: W, band, step, treeFor };
}

// `corner` is the corner being dragged ("tl", "tr", "bl" or "br"); the opposite corner stays
// put. The art grows/shrinks uniformly (aspect kept) until the requested size, a snap line,
// the first obstacle or the board/band edge — whichever limits it first — and never past the
// minimum size. Other arts are untouched. `valid` is false only for degenerate input.
// One-shot wrapper over prepareResize; returns { tree, guides, valid, rect }.
export function resizeLeafSmart(tree, id, wantW, wantH, snap = SNAP, corner = "br", ratio = DEFAULT_BOARD_RATIO, band = null, opts = null) {
  void opts;
  if (!(wantW > 0) || !(wantH > 0)) return { tree, guides: [], valid: false, rect: null };
  const ctx = prepareResize(tree, id, corner, ratio, band);
  if (!ctx) return { tree, guides: [], valid: false, rect: null };
  const result = ctx.step(wantW, wantH, snap);
  return {
    tree: result.valid ? ctx.treeFor(result.rect) : tree,
    guides: result.guides,
    valid: result.valid,
    rect: result.rect,
  };
}
