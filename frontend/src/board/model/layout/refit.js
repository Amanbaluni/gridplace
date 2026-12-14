// Fitting a saved layout to a differently-shaped window, packing everything from scratch (tidy),
// and rebuilding a tree from stored data.

import { DEFAULT_BOARD_RATIO, aspectMap, build, chain, leaves } from "./trees.js";
import { pack } from "./packing.js";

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
