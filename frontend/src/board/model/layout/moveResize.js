// Dragging and resizing one art in the free layout: snap its edges, then move only the arts it hits.

import { clamp } from "../../../utils/geometry.js";
import { makeRoom } from "./packing.js";
import { SNAP, guidesFor, snapAxis, targetsOf } from "./snap.js";
import { DEFAULT_BOARD_RATIO, H, area, boxMap, build, inBoard, leaves } from "./trees.js";

// `band` (from refitBand) is where the saved layout is shown on this board, as viewport
// fractions. When given, the dragged/resized art is kept inside it, so the commit back into home
// coordinates can never land outside the home board. Arts pushed out of the way during the drag
// may still preview outside the band; the commit clamp in unrefitTree has the final word.
const bandBox = (band, W) => (band ? { x0: band.offX * W, x1: (band.offX + band.scaleX) * W, y0: band.offY, y1: band.offY + band.scale } : null);
const clampToBand = (target, band) => {
  if (!band) return target;
  const w = Math.min(target.w, band.x1 - band.x0), h = Math.min(target.h, band.y1 - band.y0);
  return { x: clamp(target.x, band.x0, band.x1 - w), y: clamp(target.y, band.y0, band.y1 - h), w, h };
};

// Making room inside the band without teaching the packing sweeps about it: map the band onto the
// whole board, run the usual search there, and map the result back. Axis-aligned scaling keeps
// overlaps and shapes exact, so arts pushed during the drag stay inside the band in the preview
// too — what is shown is exactly what the commit clamp in unrefitTree will save.
function makeRoomInBand(boxes, id, target, W, band, deadline = 0) {
  if (!band) return makeRoom(boxes, id, target, W, deadline);
  const t = { x0: band.offX * W, sx: band.scaleX, y0: band.offY, sy: band.scale };
  const toBand = (b) => ({ x: (b.x - t.x0) / t.sx, y: (b.y - t.y0) / t.sy, w: b.w / t.sx, h: b.h / t.sy });
  const fromBand = (b) => ({ x: b.x * t.sx + t.x0, y: b.y * t.sy + t.y0, w: b.w * t.sx, h: b.h * t.sy });
  const mapped = new Map([...boxes].map(([k, b]) => [k, toBand(b)]));
  const result = makeRoom(mapped, id, toBand(target), W, deadline);
  return result ? new Map([...result].map(([k, b]) => [k, fromBand(b)])) : null;
}

const deadlineOf = (budget) => (budget ? performance.now() + budget.ms : 0);

// point = where the CENTRE of the dragged art should go, as fractions of the board.
// `snap` is how close (in board heights) an edge or middle has to be to stick. Returns the new
// tree and the guide lines to show. The art itself ends up exactly where the guides say; the
// arts it lands on are pushed out of the way.
export function moveLeafSmart(tree, id, point, snap = SNAP, ratio = DEFAULT_BOARD_RATIO, band = null, budget = null) {
  const W = ratio;
  if (!Number.isFinite(point?.u) || !Number.isFinite(point?.v)) return { tree, guides: [] };
  const list = leaves(tree);
  const boxes = boxMap(list, W);
  const me = boxes.get(id);
  if (!me) return { tree, guides: [] };
  const others = [...boxes].filter(([i]) => i !== id).map(([, b]) => b);
  const sx = snapAxis(clamp(point.u * W - me.w / 2, 0, W - me.w), me.w, targetsOf(others, "x", W), snap);
  const sy = snapAxis(clamp(point.v * H - me.h / 2, 0, H - me.h), me.h, targetsOf(others, "y", W), snap);
  const target = clampToBand(inBoard(sx.pos, sy.pos, me.w, me.h, W), bandBox(band, W));
  const result = makeRoomInBand(boxes, id, target, W, band, deadlineOf(budget));
  if (!result) return { tree, guides: [] };
  return { tree: build(list, result, W), guides: guidesFor(target, sx.hits, sy.hits) };
}

// `corner` is the corner being dragged ("tl", "tr", "bl" or "br"); the opposite corner stays put when
// possible. The edges being moved stick to nearby lines the same way a dragged art does.
export function resizeLeafSmart(tree, id, wantW, wantH, snap = SNAP, corner = "br", ratio = DEFAULT_BOARD_RATIO, band = null, budget = null) {
  const W = ratio;
  const list = leaves(tree);
  const boxes = boxMap(list, W);
  const me = boxes.get(id);
  if (!me || !(wantW > 0) || !(wantH > 0)) return { tree, guides: [] };
  const wanted = Math.sqrt((wantW * W * wantH) / area(me));
  // The floor is 5% of the board's height, but an art already shorter than that cannot be held to
  // it: clamping would push every shrink gesture *up* into a growth. Such an art keeps the same
  // 5%-of-current-size floor the pointer path in Board.jsx applies.
  const absolute = 0.05 / me.h;
  const kMin = absolute > 1 ? 0.05 : Math.max(0.05, absolute);
  const bb = bandBox(band, W);
  const kMax = Math.min(W / me.w, H / me.h, ...(bb ? [(bb.x1 - bb.x0) / me.w, (bb.y1 - bb.y0) / me.h] : []));
  let k = clamp(wanted, kMin, kMax);

  const left = corner.includes("l"), top = corner.includes("t");
  const anchorX = left ? me.x + me.w : me.x;   // the corner that stays put
  const anchorY = top ? me.y + me.h : me.y;
  const movingX = (kk) => (left ? anchorX - me.w * kk : anchorX + me.w * kk);   // the edge being dragged
  const movingY = (kk) => (top ? anchorY - me.h * kk : anchorY + me.h * kk);

  const others = [...boxes].filter(([i]) => i !== id).map(([, b]) => b);
  const xTargets = targetsOf(others, "x", W), yTargets = targetsOf(others, "y", W);
  let best = null;
  for (const t of xTargets) {
    const d = Math.abs(t.p - movingX(k));
    if (d <= snap && (!best || d < best.d)) best = { d, k: (left ? anchorX - t.p : t.p - anchorX) / me.w };
  }
  for (const t of yTargets) {
    const d = Math.abs(t.p - movingY(k));
    if (d <= snap && (!best || d < best.d)) best = { d, k: (top ? anchorY - t.p : t.p - anchorY) / me.h };
  }
  if (best) k = clamp(best.k, kMin, kMax);

  const w = me.w * k, h = me.h * k;
  const target = clampToBand(inBoard(left ? anchorX - w : anchorX, top ? anchorY - h : anchorY, w, h, W), bb);
  const result = makeRoomInBand(boxes, id, target, W, band, deadlineOf(budget));
  if (!result) return { tree, guides: [] };
  const edgeX = left ? target.x : target.x + target.w, edgeY = top ? target.y : target.y + target.h;
  const hitsX = xTargets.filter((t) => Math.abs(t.p - edgeX) < 1e-6);
  const hitsY = yTargets.filter((t) => Math.abs(t.p - edgeY) < 1e-6);
  return { tree: build(list, result, W), guides: guidesFor(target, hitsX, hitsY) };
}
