// Fitting a saved layout to a differently-shaped window, packing everything from scratch (tidy),
// and rebuilding a tree from stored data.

import { cleanRect } from "../schema.js";
import { DEFAULT_BOARD_RATIO, aspectMap, build, chain, clampLeafRect, leaves, saneRatio } from "./trees.js";
import { pack } from "./packing.js";

// Applies one rectangle transform to every leaf, leaving the tree's shape alone.
const mapRects = (tree, fn) => chain(leaves(tree).map((leaf) => (leaf.r ? { ...leaf, r: fn(leaf.r) } : leaf)));

// How a saved layout of `oldRatio` sits on a board of `newRatio`: one scale for the whole board, so
// every art keeps its shape (`scale` never grows past 1: a narrower window shrinks, a wider one just
// shows the same layout with more room around it).
const refitScale = (oldRatio, newRatio) => {
  const scale = Math.min(1, newRatio / oldRatio);
  const scaleX = (oldRatio * scale) / newRatio;
  return { scale, scaleX, offX: (1 - scaleX) / 2, offY: (1 - scale) / 2 };
};

// Where a saved layout of `homeRatio` is shown on a board of `viewportRatio`, as fractions of the
// viewport board: the rectangle [offX, offX+scaleX] x [offY, offY+scale]. Null when the shapes
// match or either is not a usable shape (the whole viewport is the band then). Drag and resize
// clamp their target into this rectangle so what the pointer does on screen is exactly what a
// commit can save back into home coordinates.
export function refitBand(homeRatio, viewportRatio) {
  if (!(homeRatio > 0) || !(viewportRatio > 0) || homeRatio === viewportRatio) return null;
  return refitScale(homeRatio, viewportRatio);
}

// Shows a layout made for a board of `oldRatio` on a board of `newRatio`, keeping every art's
// shape. Everything is scaled by the same amount so it still fits (it only shrinks, when the board
// gets narrower) and is centred. It is a pure view of the saved layout: the saved layout itself is
// never replaced by this result, so going back to the old window shape brings every art back.
export function refitTree(tree, oldRatio, newRatio) {
  if (!tree || oldRatio === newRatio) return tree;
  // A hidden or zero-width window reports a ratio of 0; there is no shape to fit to yet.
  if (!(oldRatio > 0) || !(newRatio > 0)) return tree;
  const { scale, scaleX, offX, offY } = refitScale(oldRatio, newRatio);
  return mapRects(tree, (r) => [offX + r[0] * scaleX, offY + r[1] * scale, r[2] * scaleX, r[3] * scale]);
}

// The exact inverse of `refitTree`: a layout that is being shown on a board of `viewportRatio`, put
// back into the shape its saved copy (`home`) was made for. A drag or resize happens on the shown
// tree, so this is what maps the result back before it is committed; without it, dragging after a
// window-shape change would save the shrunk view as the new home and every rotate would shrink the
// board a little further.
export function unrefitTree(tree, homeRatio, viewportRatio) {
  if (!tree || homeRatio === viewportRatio) return tree;
  if (!(homeRatio > 0) || !(viewportRatio > 0)) return tree;
  const { scale, scaleX, offX, offY } = refitScale(homeRatio, viewportRatio);
  // Clamped into the home board: a drag that ended in the letterbox margin (outside the band this
  // layout is shown in) must commit at the band's edge, never as an out-of-board home rect that
  // the stored-board schema would later reject along with the whole arrangement.
  return mapRects(tree, (r) => clampLeafRect([(r[0] - offX) / scaleX, (r[1] - offY) / scale, r[2] / scaleX, r[3] / scale]));
}

// Packs every art tightly onto the board from scratch (the "tidy" action).
export function tidyTree(arts, ratio = DEFAULT_BOARD_RATIO) {
  const W = saneRatio(ratio);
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
    // The same rule the stored-board schema applies, so a tree built here can never contain a rect
    // the engine would treat as impossible.
    const r = cleanRect(n.r);
    list.push({ id: n.id, a: n.a > 0 ? n.a : 1, r: r ?? undefined });
  }
  return chain(list);
}
