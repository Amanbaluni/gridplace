// One drag or resize, painted without React.
//
// A gesture asks the layout engine for a new tree on (at most) every frame. Handing that tree to
// React would mean a render, a reconcile of every tile and a new set of props per frame; instead the
// tree is turned into rectangles here and written straight onto the tile elements, the ghost and the
// snap guides. React hears about the result exactly once: when the board commits the drop.
//
// Everything is imperative, so this file has no hooks: Board owns the elements and passes them in.

import { computeRects, fitRect } from "../../board/model/layout/trees.js";

export const DRAG_MS = 190;   // how long the other arts take to glide out of the way

const GUIDE_POOL = 4;         // one move or resize never asks for more than two edges

// The rectangle every art gets from a layout tree, in board pixels: the same maths Board uses for a
// settled layout, so a dropped art stays exactly where the drag left it.
function tileTargets(tree, arts, size) {
  const out = new Map();
  if (!tree) return out;
  const cells = computeRects(tree);
  const shape = size.w / size.h;
  for (const art of arts) {
    const cell = cells.get(art._id);
    if (!cell) continue;
    const r = fitRect(cell, art.width / art.height, shape);
    out.set(art._id, { x: r.x * size.w, y: r.y * size.h, w: r.w * size.w, h: r.h * size.h });
  }
  return out;
}

// Where the dragged art will land. It is inside the zoomed board, so it is given board pixels.
// `invalid` paints it red: no free spot exists near the pointer, so dropping would revert.
function placeGhost(element, rect, view, invalid = false) {
  if (!element) return;
  if (!rect) { element.hidden = true; element.classList.remove("invalid"); return; }
  element.hidden = false;
  element.classList.toggle("invalid", invalid);
  element.style.setProperty("--z", view.z);
  element.style.width = `${rect.w}px`;
  element.style.height = `${rect.h}px`;
  element.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
}

// The ghost rect for a landing cell: the same aspect-fit the tiles get, so the box shows the
// art exactly as it would sit there (including a shrunk-to-fit landing). The model hands over
// W-unit boxes (x/w in board widths), while fitRect — like tileTargets above — works in
// fractions, so convert first; feeding W-units straight in floated the ghost ~a board-ratio
// too far right.
function ghostRectPx(rect, art, size) {
  if (!rect || !art) return null;
  const shape = size.w / size.h;
  const cell = { x: rect.x / shape, y: rect.y, w: rect.w / shape, h: rect.h };
  const r = fitRect(cell, art.width / art.height, shape);
  return { x: r.x * size.w, y: r.y * size.h, w: r.w * size.w, h: r.h * size.h };
}

// Snap guides are drawn on the screen, not in the zoomed board, so they stay one pixel wide at any
// zoom. A guide is a board fraction: x in width units, y in height units (height = 1).
function placeGuides(elements, guides, view, size, ratio) {
  const sx = (p) => (p / ratio) * size.w * view.z + view.tx;
  const sy = (p) => p * size.h * view.z + view.ty;
  elements.forEach((element, i) => {
    const guide = guides[i];
    if (!element) return;
    if (!guide) { element.hidden = true; return; }
    element.hidden = false;
    element.className = `guide ${guide.o}`;
    if (guide.o === "v") {
      element.style.left = `${sx(guide.p)}px`;
      element.style.top = `${sy(guide.a)}px`;
      element.style.height = `${sy(guide.b) - sy(guide.a)}px`;
      element.style.width = "";
    } else {
      element.style.top = `${sy(guide.p)}px`;
      element.style.left = `${sx(guide.a)}px`;
      element.style.width = `${sx(guide.b) - sx(guide.a)}px`;
      element.style.height = "";
    }
  });
}

export function createDragSession({ els, liveRef, targets, view, sizeRef, artsRef, reducedRef, ghost, guides, applyGeometry, syncOverlays }) {
  let active = null;   // { id, kind, base } for the gesture in progress

  // Paint the tree the layout engine found for this frame: everything except the dragged art glides
  // to its new place, the ghost shows where it lands, the guides show the edges it snapped to. The
  // first paint of a gesture also starts it and lifts the art, so there is no separate begin step.
  function paint(tree, { id, kind, guides: bands = [], ratio, valid = true, rect = null }) {
    if (!active) {
      active = { id, kind, base: targets.current };
      els.current.get(id)?.classList.toggle("dragging", kind === "move");
    }
    liveRef.current = {
      tree,
      dragId: kind === "move" ? id : null,
      resizeId: kind === "resize" ? id : null,
      guides: bands,
      valid,
    };
    const next = tileTargets(tree, artsRef.current, sizeRef.current);
    targets.current = next;
    applyGeometry(!reducedRef?.current, DRAG_MS, { targets: next, live: liveRef.current });
    const art = artsRef.current.find((a) => a._id === id);
    const ghostPx = rect ? ghostRectPx(rect, art, sizeRef.current) : next.get(id);
    placeGhost(ghost.current, ghostPx, view.get(), !valid);
    placeGuides(guides.current, bands, view.get(), sizeRef.current, ratio);
    syncOverlays();
  }

  // `keep`: the caller is committing the tree, so the tiles stay where they are until React hands
  // down the committed layout. Otherwise the base layout is put back (cancel, abort, no movement).
  function end({ keep = false } = {}) {
    const gesture = active;
    active = null;
    liveRef.current = null;
    placeGhost(ghost.current, null);
    placeGuides(guides.current, [], view.get(), sizeRef.current, 1);
    if (gesture) {
      const tile = els.current.get(gesture.id);
      tile?.classList.remove("dragging", "resizing");
      tile?.style.removeProperty("--z");
    }
    if (keep || !gesture) return;
    targets.current = gesture.base;
    applyGeometry(false, 0, { targets: gesture.base, live: null });
    syncOverlays();
  }

  return { paint, end };
}

export { GUIDE_POOL };
