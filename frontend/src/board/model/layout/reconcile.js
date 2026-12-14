// Bringing a saved layout up to date after arts were added or removed: keep every art that is still
// there exactly where it is, drop the ones that are gone, and find a home for each new one.

import { DEFAULT_BOARD_RATIO, aspectMap, boxMap, build, leaves } from "./trees.js";
import { insert, pack } from "./packing.js";

export function reconcile(tree, arts, ratio = DEFAULT_BOARD_RATIO) {
  const W = ratio;
  const aspects = aspectMap(arts);
  const old = leaves(tree);
  const list = old.filter((l) => l.r && aspects.has(l.id));
  const present = new Set(list.map((l) => l.id));
  const fresh = arts.filter((a) => !present.has(a._id)).map((a) => ({ id: a._id, a: aspects.get(a._id) }));
  if (!fresh.length && list.length === old.length) return tree;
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
