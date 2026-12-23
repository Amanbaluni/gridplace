// One drag or resize, painted without React.
//
// Pointer drags/resizes use the delta paths: neighbours are locked, so a move only updates the
// ghost and guides (the dragged tile follows the pointer in Board), and a resize writes just
// the resized tile (plus ghost/guides). The tree is built once on drop by Board, not per frame.
// Keyboard grab still paints a full tree through `paint`, since its steps are discrete.
//
// Everything is imperative, so this file has no hooks: Board owns the elements and passes them in.

import { computeRects, fitCellPx, saneRatio } from "../../board/model/layout/trees.js";

export const DRAG_MS = 190;   // how long a committed layout glides when a gesture commits mid-render

const GUIDE_POOL = 4;         // one move or resize never asks for more than two edges

// The rectangle every art gets from a layout tree, in board pixels: the same maths Board uses for a
// settled layout, so a dropped art stays exactly where the drag left it.
function tileTargets(tree, arts, size) {
  const out = new Map();
  if (!tree) return out;
  const cells = computeRects(tree);
  for (const art of arts) {
    const cell = cells.get(art._id);
    if (!cell) continue;
    out.set(art._id, fitCellPx(cell, art.width / art.height, size));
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
// W-unit boxes (x/w in board widths, where the board width is the logical `ratio`), while
// fitRect — like tileTargets above — works in fractions, so convert first (dividing by the
// ratio, exactly as toLeaf stores the dropped leaf); feeding W-units straight in floated the
// ghost ~a board-ratio too far right, and dividing by the pixel shape instead made the ghost
// drift from the tile whenever the board element's own shape differed from its old size.
function ghostRectPx(rect, art, size, ratio) {
  if (!rect || !art) return null;
  const W = saneRatio(ratio);
  const cell = { x: rect.x / W, y: rect.y, w: rect.w / W, h: rect.h };
  return fitCellPx(cell, art.width / art.height, size);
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

export function createDragSession({ els, geom, anims, liveRef, targets, view, sizeRef, artsRef, reducedRef, ghost, guides, deps }) {
  let active = null;   // { id, kind, base, art } for the gesture in progress

  const latestDeps = () => deps?.current ?? {};
  const artOf = (id) => artsRef.current.find((a) => a._id === id) ?? null;
  function begin(id, kind) {
    if (!active) {
      active = { id, kind, base: targets.current, art: artOf(id) };
      els.current.get(id)?.classList.toggle("dragging", kind === "move");
    }
    return active;
  }
  // Paint a whole layout tree (keyboard grab, discrete steps): turns the tree into tile targets,
  // applies them through the geometry hook, and moves the ghost/guides.
  function paint(tree, { id, kind, guides: bands = [], ratio, valid = true, rect = null }) {
    const a = begin(id, kind);
    liveRef.current = {
      tree,
      dragId: kind === "move" ? id : null,
      resizeId: kind === "resize" ? id : null,
      guides: bands,
      valid,
    };
    const next = tileTargets(tree, artsRef.current, sizeRef.current);
    targets.current = next;
    latestDeps().applyGeometry?.(!reducedRef?.current, DRAG_MS, { targets: next, live: liveRef.current });
    const v = view.get();
    const ghostPx = rect ? ghostRectPx(rect, a.art, sizeRef.current, ratio) : next.get(id);
    placeGhost(ghost.current, ghostPx, v, !valid);
    placeGuides(guides.current, bands, v, sizeRef.current, ratio);
    latestDeps().syncOverlays?.();
  }

  // Pointer move preview: neighbours are locked and the dragged tile follows the pointer in
  // Board, so only the ghost and guides change. No tree, no tile map, no DOM scan.
  function paintChrome({ id, kind = "move", guides: bands = [], ratio, valid = true, rect = null }) {
    const a = begin(id, kind);
    const v = view.get();
    liveRef.current = {
      tree: null,
      dragId: kind === "move" ? id : null,
      resizeId: kind === "resize" ? id : null,
      guides: bands,
      valid,
    };
    const ghostPx = rect ? ghostRectPx(rect, a.art, sizeRef.current, ratio) : null;
    placeGhost(ghost.current, ghostPx, v, !valid);
    placeGuides(guides.current, bands, v, sizeRef.current, ratio);
    latestDeps().syncOverlays?.();
  }

  // Pointer resize preview: only the resized tile changes; write its rect directly instead of
  // rebuilding every tile target (and keep the ghost/guides in sync).
  function paintRect({ id, kind = "resize", guides: bands = [], ratio, valid = true, rect = null }) {
    const a = begin(id, kind);
    const v = view.get();
    const size = sizeRef.current;
    liveRef.current = {
      tree: null,
      dragId: kind === "move" ? id : null,
      resizeId: kind === "resize" ? id : null,
      guides: bands,
      valid,
    };
    const px = rect ? ghostRectPx(rect, a.art, size, ratio) : null;
    const el = els.current.get(id);
    if (el && px) {
      const prev = geom?.current.get(id);
      // Same sub-half-pixel skip as useTileGeometry's glides (unless reduced motion).
      const tiny = !reducedRef?.current && prev
        && Math.abs(px.x - prev.x) < 0.5 && Math.abs(px.y - prev.y) < 0.5
        && Math.abs(px.w - prev.w) < 0.5 && Math.abs(px.h - prev.h) < 0.5;
      if (!tiny) {
        const running = anims?.current.get(id);
        if (running) { running.cancel(); anims.current.delete(id); }
        el.style.setProperty("width", `${px.w}px`);
        el.style.setProperty("height", `${px.h}px`);
        el.style.setProperty("transform", `translate(${px.x}px, ${px.y}px)`);
        geom?.current.set(id, px);
      }
    }
    placeGhost(ghost.current, px, v, !valid);
    placeGuides(guides.current, bands, v, size, ratio);
    latestDeps().syncOverlays?.();
  }

  // `keep`: the caller is committing the tree, so the tiles stay where they are until React hands
  // down the committed layout. Otherwise the base layout is put back (cancel, abort, no movement).
  function end({ keep = false } = {}) {
    const gesture = active;
    active = null;
    liveRef.current = null;
    const v = view.get();
    placeGhost(ghost.current, null, v);
    placeGuides(guides.current, [], v, sizeRef.current, 1);
    if (gesture) {
      const tile = els.current.get(gesture.id);
      tile?.classList.remove("dragging", "resizing");
      tile?.style.removeProperty("--z");
    }
    if (keep || !gesture) return;
    targets.current = gesture.base;
    latestDeps().applyGeometry?.(false, 0, { targets: gesture.base, live: null });
    latestDeps().syncOverlays?.();
  }

  return { paint, paintChrome, paintRect, end };
}

export { GUIDE_POOL };
