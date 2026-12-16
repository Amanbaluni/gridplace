// Compatibility entry point for the free-layout engine. The implementation is split by concern:
//
//   trees.js         leaves, boxes, rectangles, defaults
//   spatialIndex.js  the grid used to ask "does this hit anything?"
//   packing.js       candidate spots, settle, insert, first-time pack, grow
//   snap.js          snap targets and guide lines
//   moveResize.js    moveLeafSmart / resizeLeafSmart
//   reconcile.js     reconcile
//   refit.js         refitTree / tidyTree / parseTree
//
// Only the public API is re-exported; the helpers stay private to their module.

export { DEFAULT_BOARD_RATIO, aspectMap, computeRects, fitRect } from "./trees.js";
export { moveLeafSmart, resizeLeafSmart } from "./moveResize.js";
export { reconcile } from "./reconcile.js";
export { parseTree, refitBand, refitTree, tidyTree, unrefitTree } from "./refit.js";
