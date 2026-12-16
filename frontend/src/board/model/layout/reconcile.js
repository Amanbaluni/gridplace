// Bringing a saved layout up to date after arts were added or removed: keep every art that is still
// there exactly where it is, drop the ones that are gone, and find a home for each new one.

import { DEFAULT_BOARD_RATIO, aspectMap, boxMap, build, clampLeafRect, leaves, saneRatio, usableRect } from "./trees.js";
import { insert, pack } from "./packing.js";

export function reconcile(tree, arts, ratio = DEFAULT_BOARD_RATIO) {
  const W = saneRatio(ratio);
  const aspects = aspectMap(arts);
  const old = leaves(tree);
  // A saved leaf is kept where it is, but never outside the board: unusable rects drop the leaf
  // (the art is then treated as new and packed in), usable ones are clamped in. Without this a
  // hand-edited or margin-committed rect would be preserved verbatim and render off-board forever.
  let sanitised = false;
  const list = [];
  for (const l of old) {
    if (!usableRect(l.r) || !aspects.has(l.id)) continue;
    const r = clampLeafRect(l.r);
    if (r.some((v, i) => v !== l.r[i])) sanitised = true;
    list.push(r === l.r ? l : { ...l, r });
  }
  const present = new Set(list.map((l) => l.id));
  const fresh = arts.filter((a) => !present.has(a._id)).map((a) => ({ id: a._id, a: aspects.get(a._id) }));
  if (!fresh.length && list.length === old.length && !sanitised) return tree;
  if (!list.length) {
    const packed = fresh.length ? pack(fresh, W) : null;
    return packed ? build(fresh, packed, W) : null;
  }

  // deleted arts just leave their space free; new ones are added one at a time
  let boxes = boxMap(list, W);
  const all = [...list];
  for (const leaf of fresh) {
    const next = insert(boxes, leaf.id, leaf.a, W);
    if (!next) {
      // no room even after shrinking: lay everything out again rather than leave the art invisible
      const everyone = arts.map((a) => ({ id: a._id, a: aspects.get(a._id) }));
      const packed = pack(everyone, W);
      return packed ? build(everyone, packed, W) : tree;
    }
    boxes = next;
    all.push(leaf);
  }
  return build(all, boxes, W);
}
