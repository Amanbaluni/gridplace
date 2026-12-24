import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import TileLayer from "./board/TileLayer.jsx";
import OverlayLayer from "./board/OverlayLayer.jsx";
import { CORNERS } from "../utils/geometry.js";
import EmptyState from "./board/EmptyState.jsx";
import { useCanvasView } from "../hooks/useCanvasView.js";
import { useBoardKeyboard } from "../hooks/useBoardKeyboard.js";
import { useBoardChrome } from "../hooks/useBoardChrome.js";
import { useTileGeometry } from "../hooks/useTileGeometry.js";
import { useReducedMotion } from "../hooks/useReducedMotion.js";
import { useLatest } from "../hooks/useLatest.js";
import { DRAG_MS, GUIDE_POOL, createDragSession } from "./board/DragSession.js";
import { aspectMap, computeRects, fitCellPx } from "../board/model/layout/trees.js";
import { prepareMove, prepareResize } from "../board/model/layout/moveResize.js";
import { refitBand } from "../board/model/layout/refit.js";
import { SNAP } from "../board/model/layout/snap.js";
import { arrange } from "../board/model/layout/arrangements.js";
import { holdWork } from "../utils/workQueue.js";
import { WHOLE_BOARD, clampView, fitView } from "../utils/viewMath.js";

const DRAG_THRESHOLD = 4;     // pixels a press has to move before it counts as a drag
const TOUCH_THRESHOLD = 10;
const SNAP_PX = 14;           // the one small zone (on screen): snap validity and the
                              // smaller-space search both look only this far from the art
const MODE_MS = 520, LAYOUT_MS = 340;   // how long arts take to glide to a new place (drag: DRAG_MS)

const LONG_PRESS_MS = 450;    // a finger held this long on an art (free layout) shows its resize grips

// The board is a fixed window onto a bigger, zoomable board. Four arrangements:
//   grid / sorted / collage   worked out from the arts alone, locked (no drag or resize)
//   free                      the layout you make yourself (`tree`); drag and resize arts
// Performance notes:
//  * pan and zoom are written straight to the DOM (see useCanvasView), React never sees them
//  * arts far off screen are hidden, so only what you can see (plus a margin) is drawn
//  * every art's size and place is set from here, and changes glide with transform animations
//    (they run on the GPU), so nothing re-renders or re-layouts while arts move

/**
 * @typedef {Object} BoardProps
 * @property {Array<{_id:string,name:string,tx:number,ty:number,px:number,py:number,width:number,height:number}>} arts
 * @property {Set<string>} tracked - ids pickTracked selected for Compare overlays.
 * @property {Object|null} tree - the saved free tree refitted to this window (null when empty).
 * @property {string} mode - "free" | "grid" | "collage".
 * @property {number} ratio - viewport width/height the shown tree is laid out in.
 * @property {number} homeRatio - shape the saved tree was made for (the refit band derives from it).
 * @property {number} seed - collage shuffle seed.
 * @property {boolean} firstRun - teaching state (empty-state hints).
 * @property {string|null} highlightedId - art with the fading accent outline (visual only).
 * @property {string|null} selectedId - persistent selection behind the AT attributes.
 * @property {boolean} showChanges - Compare overlays visible.
 * @property {{id:string,n:number}|null} focus - asks the board to zoom to an art (n increments per ask).
 * @property {string} sortBy - grid order ("name" | "newest" | "size").
 * @property {(id:string)=>void} onSelect
 * @property {(tree:Object, change:{id:string,type:string})=>void} onCommit - one commit per drop.
 * @property {()=>void} onAdd - open the upload dialog.
 * @property {()=>boolean} onBoardPress - true when the press closed the tray (suppresses picking).
 * @property {(text:string)=>void} onNameFlash - status-rail name/grab announcements.
 * @property {()=>void} [onGripsShown] - first touch long-press showed the resize grips.
 * @param {BoardProps} props
 */
function Board({ arts, tracked, changedIds, flash, tree, mode, ratio, homeRatio, seed, firstRun, highlightedId, selectedId, showChanges, focus, sortBy, onSelect, onCommit, onAdd, onBoardPress, onNameFlash, onGripsShown, onArtContextMenu, onFocusWheelOut, onDoubleClickEmpty }) {
  const boardRef = useRef(null);   // the window onto the board: fixed size, never transformed
  const viewRef = useRef(null);    // the board itself: moved and scaled
  const sizeRef = useRef({ w: window.innerWidth, h: window.innerHeight });
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const reducedMotion = useReducedMotion();
  const reducedRef = useRef(reducedMotion);
  useLayoutEffect(() => { reducedRef.current = reducedMotion; }, [reducedMotion]);

  const gesture = useRef(null);        // a drag or resize of an art (free mode)
  const touchStart = useRef(null);     // where and when a finger went down, to tell a swipe from a slow drag
  const press = useRef(null);          // a press on an art that may turn out to be a click
  const emptyPress = useRef(null);     // a press on empty space that may turn out to be a click (deselect)
  const renders = useRef(0);           // proves a gesture paints without re-rendering React (read by e2e)
  const frame = useRef(0);
  const hoverFrame = useRef(0);       // rAF id for coalesced hover-tag positioning
  const hoverPoint = useRef(null);    // latest pointer position awaiting that frame
  const boardRect = useRef(null);     // cached .board rect for the tag; invalidated on resize
  const tagSize = useRef({ id: null, w: 0, h: 0 });   // the tag's measured size for its current art
  const hover = useRef({ id: null });
  const hideHover = () => { if (grips.current === null) setHover(null, null); };
  const overlay = useRef({ handles: {} });   // outline / handle / name tag elements, filled by OverlayLayer
  const refocus = useRef(null);        // after the window changes shape: { id, until } the art to keep in view
  const grips = useRef(null);          // touch screens: the art whose resize grips are showing
  const longPress = useRef(0);
  const liveRef = useRef(null);        // { tree, dragId, resizeId, guides } while a gesture is in progress
  const artsRef = useRef(arts);
  const ghostRef = useRef(null);       // where the dragged art will land
  const guideRefs = useRef([]);        // the snap-guide elements (a small pool, reused)

  // Both counters are committed state, not render-body writes: under StrictMode a render may be
  // replayed or discarded, and then `data-renders` would not measure commits any more.
  useLayoutEffect(() => { renders.current++; });
  useLayoutEffect(() => { artsRef.current = arts; });

  const artById = useMemo(() => new Map(arts.map((a) => [a._id, a])), [arts]);
  const aspects = useMemo(() => aspectMap(arts), [arts]);
  const free = mode === "free";

  // ---- where everything goes
  const arranged = useMemo(() => (free ? null : arrange(mode, arts, ratio, seed, sortBy)), [free, mode, arts, ratio, seed, sortBy]);
  const shown = tree;
  const freeCells = useMemo(() => (free && shown ? computeRects(shown) : null), [free, shown]);
  const cells = free ? freeCells : arranged;

  // every art's rectangle in board pixels (the art's own shape inside its cell)
  const targets = useMemo(() => {
    const out = new Map();
    if (!cells) return out;
    for (const art of arts) {
      const cell = cells.get(art._id);
      if (!cell) continue;
      out.set(art._id, fitCellPx(cell, art.width / art.height, size));
    }
    return out;
  }, [arts, cells, size]);

  // ---- the view
  const view = useCanvasView({
    boardRef, viewRef, sizeRef,
    onChange: (v) => { holdWork(); cull(v); syncOverlays(v); syncFocus(v); syncBadge(v); syncBackLayer(v); },
    onFocusWheelOut,
    onPinchStart: () => {
      cancelGesture(); press.current = null; emptyPress.current = null; touchStart.current = null;
      clearTimeout(longPress.current);
      focusRef.current.id = null; focusRef.current.hold = false;   // a pinch leaves single-art view
      syncFocus(view.get());
    },
  });

  // ---- tiles, view, and the hints that go with it
  const { els, geom, anims, targetsRef, register, cull, revealAlong, applyGeometry } = useTileGeometry({
    view, sizeRef, targets, liveRef, gesture, syncOverlays,
  });

  // One gesture at a time. It paints the ghost/guides (and the resized tile) itself and leaves
  // React alone until the drop is committed (see board/DragSession.js).
  const sessionRef = useRef(null);
  const dragDeps = useLatest({ applyGeometry, syncOverlays });
  // Created once, after mount: the session reads the latest geometry/overlay callbacks through
  // dragDeps and everything else through refs, so later renders never leave it with stale closures.
  useLayoutEffect(() => {
    if (!sessionRef.current) {
      sessionRef.current = createDragSession({
        els, geom, anims, liveRef, targets: targetsRef, view, sizeRef, artsRef, reducedRef,
        ghost: ghostRef, guides: guideRefs, deps: dragDeps,
      });
    }
    // Create-once: later renders' closures must not replace the live session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Arts that are about to come into view are shown first and the glide starts two frames later:
  // the browser's one-off cost of painting them lands while nothing is moving yet, instead of as
  // a hitch in the first frames of the glide. (Already gliding: just aim at the new place.)
  const glideToken = useRef(0);
  function glideTo(target) {
    focusRef.current.hold = false;
    revealAlong(target);
    // Reduced motion: arrive. (The pan/zoom under the pointer stays direct; see useReducedMotion.)
    if (reducedRef.current) { view.set(target); return; }
    const token = ++glideToken.current;
    if (view.isAnimating()) { view.animateTo(target); return; }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (token === glideToken.current) view.animateTo(target);
    }));
  }

  const {
    focusRef, leavingRef,
    syncFocus, syncBackLayer, syncBadge, badgeRef, flashName, zoomToArt,
  } = useBoardChrome({
    boardRef, els, sizeRef, targetsRef, view,
    screenRect, eachHandle, hideHoverChrome, getHoverId: () => hover.current.id, glideTo, artName: labelFor, onNameFlash,
  });

  const { selectedRef, selectByKey } = useBoardKeyboard({
    boardRef, targetsRef, sizeRef, view, focusRef,
    onSelect, zoomToArt, flashName, glideTo, syncFocus,
    cancelGesture, hasGesture: () => !!gesture.current,
    isGrabbed, grabToggle, grabStep, grabCycle, grabDrop, grabCancel,
  });

  // The name shown on hover and in the single-art bar.
  function labelFor(id) {
    return artById.get(id)?.name ?? "";
  }

  // The hover name tag carries the art's dimensions as well as its name.
  function tagLabelFor(id) {
    const art = artById.get(id);
    return art ? `${art.name} · ${art.width} × ${art.height}` : "";
  }

  const prevMode = useRef({ mode, seed });

  const prevSize = useRef(size);
  useLayoutEffect(() => {
    targetsRef.current = targets;
    const modeChanged = prevMode.current.mode !== mode || prevMode.current.seed !== seed;
    const resized = prevSize.current !== size;
    prevMode.current = { mode, seed };
    prevSize.current = size;
    const dragging = !!(liveRef.current?.dragId || liveRef.current?.resizeId);
    // The board changed underneath an active gesture (remote adoption, undo):
    // its base snapshot is stale, so cancel it and let the new layout paint clean.
    if (gesture.current || grab.current) cancelGesture();
    applyGeometry(!resized && !reducedMotion, modeChanged ? MODE_MS : dragging ? DRAG_MS : LAYOUT_MS);
    // The window changed shape (a phone turned sideways) and the arts moved: keep the art that filled the
    // window filling it, instead of staring at whatever is now where it used to be.
    const keep = refocus.current;
    if (keep && performance.now() < keep.until && targets.get(keep.id)) {
      view.set(fitView(targets.get(keep.id), sizeRef.current.w, sizeRef.current.h));
    }
    if (grips.current !== null && !targets.has(grips.current)) hideGrips();   // that art is gone
    cull();
    syncOverlays();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets]);

  // switching arrangement: forget any half-done gesture and show the whole board
  useEffect(() => {
    cancelGesture();
    press.current = null;
    clearTimeout(longPress.current);
    hideGrips();   // pinned touch grips would otherwise stay where the art used to be
    hideHover();
    glideTo(WHOLE_BOARD);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, seed]);

  // Compare layer (prototype): dim/stagger is a DOM transition-delay sweep over
  // the tile elements at toggle time only — cleared once the sweep settles, and
  // cleared immediately if Compare is switched off mid-sweep (cleanup must not
  // leave stale delays on the tiles).
  useEffect(() => {
    if (!showChanges) return undefined;
    const list = artsRef.current;
    list.forEach((art, i) => {
      const el = els.current.get(art._id);
      if (el) el.style.transitionDelay = `${Math.min(i, 16) * 45}ms`;
    });
    const clear = () => {
      list.forEach((art) => { const el = els.current.get(art._id); if (el) el.style.transitionDelay = ""; });
    };
    const t = setTimeout(clear, 800 + Math.min(list.length, 16) * 45);
    return () => { clearTimeout(t); clear(); };
    // Toggle-time only: artsRef/els are stable refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showChanges]);

  // the window changed size: keep the view legal
  useEffect(() => {
    const el = boardRef.current;
    let raf = 0;
    const observer = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width), h = Math.round(entry.contentRect.height);
      if (!w || !h || (w === sizeRef.current.w && h === sizeRef.current.h)) return;
      // single-art view: remember which art, so it is brought back into view once the arts have been rearranged
      if (focusRef.current.on && focusRef.current.id) refocus.current = { id: focusRef.current.id, until: performance.now() + 800 };
      sizeRef.current = { w, h };
      boardRect.current = null;   // the hover tag's cached board rect no longer matches
      view.set(clampView(view.get(), w, h));
      // The React commit is rAF-throttled (at most one render per frame, always landing the latest
      // size): a window drag fires this observer dozens of times a second, and sizeRef above has
      // already moved the view synchronously, so nothing user-visible waits on the commit.
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; setSize({ w: sizeRef.current.w, h: sizeRef.current.h }); });
    });
    observer.observe(el);
    return () => { observer.disconnect(); if (raf) cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A gesture must not outlive the window: a tab switch, a phone call or a lost focus would leave the
  // art stuck mid-drag (and its commit never happening). Escape is handled by the keyboard hook.
  useEffect(() => {
    const abort = () => {
      if (!gesture.current) return;
      clearTimeout(longPress.current);
      view.endPan();
      press.current = null;
      cancelGesture();
    };
    const onVisibility = () => { if (document.hidden) abort(); };
    window.addEventListener("blur", abort);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", abort);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- zooming to an art (a null id asks for the whole board)
  useEffect(() => {
    if (!focus) return;
    if (focus.id) { selectedRef.current = focus.id; zoomToArt(focus.id); }
    else glideTo(WHOLE_BOARD);
  }, [focus, selectedRef, zoomToArt]);

  // ---- outlines, resize handle and name tag (drawn on screen, so they stay the same size at any zoom)
  function screenRect(id, v = view.get()) {
    const t = geom.current.get(id) ?? targetsRef.current.get(id);
    return t && { x: t.x * v.z + v.tx, y: t.y * v.z + v.ty, w: t.w * v.z, h: t.h * v.z };
  }

  function place(el, r) {
    el.style.transform = `translate(${r.x}px, ${r.y}px)`;
    el.style.width = `${r.w}px`;
    el.style.height = `${r.h}px`;
  }

  function syncOverlays(v = view.get()) {
    const o = overlay.current;
    if (o.select && o.selectId) {
      // While gliding the outline is visibility:hidden (.gliding), so positioning it per frame
      // is pure waste: sync it once when the view settles (the settled frame is not animating).
      const gliding = view.isAnimating();
      o.select.classList.toggle("gliding", gliding);
      if (!gliding) {
        const r = screenRect(o.selectId, v);
        if (r) place(o.select, r);
      }
    }
    const id = hover.current.id;
    if (id && o.hover) {
      const r = screenRect(id, v);
      if (r) {
        place(o.hover, r);
        o.hover.classList.toggle("busy", anims.current.has(id));   // not while the art is still gliding
        if (handleVisible()) {
          const s = Math.max(10, Math.min(hover.current.touch ? 34 : 18, Math.min(r.w, r.h) * 0.4));
          eachHandle((el, c) => place(el, { x: c.includes("l") ? r.x : r.x + r.w - s, y: c.includes("t") ? r.y : r.y + r.h - s, w: s, h: s }));
        }
      }
    }
  }

  // not while an art fills the window (single-art view): there, dragging moves the board and a swipe
  // goes to the neighbouring art, so an art can't be moved or resized by accident
  const handleVisible = () => mode === "free" && !focusRef.current.on && !gesture.current?.moved;

  function eachHandle(fn) {
    const hs = overlay.current.handles;
    if (hs) for (const c of CORNERS) if (hs[c]) fn(hs[c], c);
  }

  // touch screens: the grips of one art stay until the next press somewhere else
  function showGrips(id) {
    grips.current = id;
    hover.current = { id, touch: true };
    eachHandle((el) => { el.classList.add("touch"); el.classList.toggle("on", handleVisible()); });
    syncOverlays();
  }
  function hideGrips() {
    if (grips.current === null) return;
    grips.current = null;
    hover.current = { id: null, touch: false };
    eachHandle((el) => el.classList.remove("on", "touch"));
  }

  function setHover(artId, e, touch = false) {
    const o = overlay.current, h = hover.current;
    if (!o.hover) return;
    // in single-art view only that art can be pointed at: the dimmed ones around it stay quiet
    const f = focusRef.current;
    const id = f.on && artId !== f.id ? null : artId;
    if (id !== h.id || touch !== h.touch) {
      h.id = id;
      h.touch = touch;
      o.hover.classList.toggle("on", !!id && !touch);
      eachHandle((el) => { el.classList.toggle("on", !!id && handleVisible()); el.classList.toggle("touch", touch); });
      if (o.tag) {
        o.tag.classList.toggle("on", !!id && !touch);
        if (id) o.tag.textContent = tagLabelFor(id);
      }
      if (id) syncOverlays();
    }
    if (id && !touch && e && o.tag) {
      // Coalesced to one rAF: pointermove can fire hundreds of times a second, and each frame
      // needs at most one board-rect read (cached across frames, dropped on resize) and, when
      // the hovered art changes, one tag-size measure. The tag follows within the same frame.
      hoverPoint.current = { x: e.clientX, y: e.clientY, id };
      if (!hoverFrame.current) {
        hoverFrame.current = requestAnimationFrame(() => {
          hoverFrame.current = 0;
          const pt = hoverPoint.current, tag = overlay.current.tag;
          if (!pt || !tag || hover.current.id !== pt.id) return;
          boardRect.current ??= boardRef.current.getBoundingClientRect();
          const box = boardRect.current;
          if (tagSize.current.id !== pt.id) {
            tagSize.current = { id: pt.id, w: tag.offsetWidth, h: tag.offsetHeight };
          }
          const { w: tw, h: th } = tagSize.current;
          let x = pt.x - box.left + 14, y = pt.y - box.top + 18;
          if (x + tw > box.width - 8) x = pt.x - box.left - tw - 14;
          if (y + th > box.height - 8) y = pt.y - box.top - th - 14;
          tag.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
        });
      }
    }
  }

  // ---- keyboard grab (U-04): Space picks the selected art up, arrows move it, Shift+arrows
  // resize it (aspect kept, like the pointer), [ ] choose the anchored corner, PageDown/PageUp
  // repeat the last step fivefold, Space/Enter drops (one commit, one undo step), Esc cancels.
  // Plain arrows keep their listbox navigation role while nothing is grabbed. Previews paint
  // through the same DragSession as pointer drags; the drop recomputes the same locked search.
  const grab = useRef(null);
  const GRAB_CORNERS = ["br", "bl", "tl", "tr"];
  const CORNER_LABELS = { br: "bottom-right", bl: "bottom-left", tl: "top-left", tr: "top-right" };

  function isGrabbed() { return !!grab.current; }

  function grabPreview(g) {
    // Cache the prepared context like pointer gestures do (prepared once per grab,
    // invalidated by ratio/home-ratio/corner changes): arrow-key repeat otherwise
    // re-splits the whole tree and re-searches from scratch on every step.
    const band = refitBand(homeRatio, ratio);
    if (g.kind === "resize") {
      if (!g.resizeCtx || g.resizeCtx.ratio !== ratio || g.ctxHomeRatio !== homeRatio || g.ctxCorner !== g.corner) {
        g.resizeCtx = prepareResize(g.base, g.id, g.corner, ratio, band);
        g.ctxHomeRatio = homeRatio;
        g.ctxCorner = g.corner;
      }
      const r = g.resizeCtx.step(g.size.w, g.size.h, SNAP);
      return { ...r, tree: g.resizeCtx.treeFor(r.rect) };
    }
    if (!g.moveCtx || g.moveCtx.ratio !== ratio || g.ctxHomeRatio !== homeRatio) {
      g.moveCtx = prepareMove(g.base, g.id, ratio, band);
      g.ctxHomeRatio = homeRatio;
    }
    const r = g.moveCtx.step(g.center, SNAP);
    return { ...r, tree: g.moveCtx.treeFor(r.rect) };
  }

  function grabPaint(g, result) {
    g.latest = result.tree;
    g.valid = result.valid;
    sessionRef.current.paint(result.tree, { id: g.id, kind: g.kind, guides: result.guides, ratio, valid: result.valid, rect: result.rect });
    // The grabbed tile itself: paint() leaves it to the pointer transform on pointer drags, so a
    // keyboard grab writes its landing rect directly (the drop's React render lands identically).
    const el = els.current.get(g.id), t = targetsRef.current.get(g.id);
    if (el && t) {
      el.style.setProperty("width", `${t.w}px`);
      el.style.setProperty("height", `${t.h}px`);
      el.style.setProperty("transform", `translate(${t.x}px, ${t.y}px)`);
    }
  }

  function grabToggle() {
    if (grab.current) { grabDrop(); return true; }
    const id = selectedRef.current;
    if (mode !== "free" || !id) return false;
    const cell = computeRects(tree).get(id);
    if (!cell) return false;
    grab.current = {
      id, base: tree,
      center: { u: cell.x + cell.w / 2, v: cell.y + cell.h / 2 },
      size: { w: cell.w, h: cell.h },
      corner: "br", kind: "move", latest: null, lastDir: "right", lastResize: false,
    };
    showGrips(id);
    onNameFlash?.(`Grabbed ${labelFor(id)} — arrows move, Shift+arrows resize, [ ] corner, Space drops`);
    return true;
  }

  function grabStep(dir, resize, largeDir) {
    const g = grab.current;
    if (!g) return;
    const stepV = largeDir ? 0.05 : 0.01;
    const stepU = stepV / ratio;
    let dx = 0, dy = 0;
    if (dir) {
      g.lastDir = dir;
      g.lastResize = resize;
      dx = dir === "right" ? stepU : dir === "left" ? -stepU : 0;
      dy = dir === "down" ? stepV : dir === "up" ? -stepV : 0;
    } else {
      dx = (g.lastDir === "right" ? stepU : g.lastDir === "left" ? -stepU : 0) * largeDir;
      dy = (g.lastDir === "down" ? stepV : g.lastDir === "up" ? -stepV : 0) * largeDir;
      resize = g.lastResize;
    }
    if (resize) {
      g.kind = "resize";
      g.size = { w: Math.max(0.02, g.size.w + dx), h: Math.max(0.02, g.size.h + dy) };
    } else {
      g.kind = "move";
      g.center = { u: g.center.u + dx, v: g.center.v + dy };
    }
    grabPaint(g, grabPreview(g));
  }

  function grabCycle(delta) {
    const g = grab.current;
    if (!g) return;
    const i = GRAB_CORNERS.indexOf(g.corner);
    g.corner = GRAB_CORNERS[(i + delta + GRAB_CORNERS.length) % GRAB_CORNERS.length];
    onNameFlash?.(`Resize corner: ${CORNER_LABELS[g.corner]}`);
    if (g.kind === "resize") grabPaint(g, grabPreview(g));
  }

  function grabDrop() {
    const g = grab.current;
    if (!g) return;
    grab.current = null;
    const exact = grabPreview(g);
    if (exact.valid === false) {           // no valid spot near: revert, like an invalid pointer drop
      sessionRef.current.end({ keep: false });
      hideGrips();
      return;
    }
    sessionRef.current.end({ keep: true });
    hideGrips();
    if (exact.tree && exact.tree !== g.base) onCommit(exact.tree, { id: g.id, type: g.kind });
  }

  function grabCancel() {
    if (!grab.current) return;
    grab.current = null;
    sessionRef.current.end({ keep: false });
    hideGrips();
  }

  // the accent outline of the selected art: shown, then it fades out by itself
  useEffect(() => {
    const o = overlay.current;
    if (!o.select) return;
    if (highlightedId) {
      o.selectId = highlightedId;
      syncOverlays();
      o.select.classList.add("on");
    } else {
      o.select.classList.remove("on");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightedId]);

  // ---- gestures
  function stopFrame() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }

  // the pressed art was lifted above everything (see onPointerDown); put it back, or it would stay
  // above the single-art view's dimming layer
  function dropTile(g) {
    const el = els.current.get(g.id);
    if (el) { el.style.zIndex = ""; el.style.removeProperty("--z"); }
  }

  function cancelGesture() {
    stopFrame();
    if (grab.current) grabCancel();
    if (gesture.current) dropTile(gesture.current);
    gesture.current = null;
    sessionRef.current.end();
  }

  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    cancelAnimationFrame(hoverFrame.current);
    clearTimeout(longPress.current);
  }, []);

  const [ctrlHeld, setCtrlHeld] = useState(false);
  useEffect(() => {
    const sync = (e) => setCtrlHeld(e.ctrlKey || e.metaKey);
    const off = () => setCtrlHeld(false);
    window.addEventListener("keydown", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("blur", off);
    };
  }, []);

  function onPointerDown(e) {
    if (view.isPinching() || e.button !== 0) return;
    if (grab.current) grabCancel();   // a pointer press abandons a keyboard grab (restores base)
    touchStart.current = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
    const target = e.target;
    if (target.closest(".empty-add")) return;   // a real button: leave it alone
    if (onBoardPress()) {   // this press closed the tray: it may move the board, but never picks an art
      e.preventDefault();
      view.startPan(e);
      press.current = null;
      touchStart.current = null;
      return;
    }
    leavingRef.current = null;   // a new touch or click takes over from a zoom-out in progress
    const handle = target.closest(".resize-handle");
    const tileEl = target.closest(".art-tile");
    clearTimeout(longPress.current);
    if (grips.current !== null && !handle && tileEl?.dataset.id !== grips.current) hideGrips();
    if (e.ctrlKey || e.metaKey || (!tileEl && !handle)) {
      // empty space (or Ctrl + anything) moves the board around
      e.preventDefault();
      if (e.pointerType === "touch") hideHover();
      view.startPan(e);
      press.current = null;
      emptyPress.current = { x0: e.clientX, y0: e.clientY, threshold: e.pointerType === "touch" ? TOUCH_THRESHOLD : DRAG_THRESHOLD };
      return;
    }
    const id = handle ? hover.current.id : tileEl.dataset.id;
    if (!id) return;
    boardRef.current.setPointerCapture(e.pointerId);
    const threshold = e.pointerType === "touch" ? TOUCH_THRESHOLD : DRAG_THRESHOLD;
    press.current = { id, x0: e.clientX, y0: e.clientY, moved: false, threshold, resize: !!handle };
    if (e.pointerType === "touch") setHover(id, null, true);   // a finger has no hover: the last art touched shows its handle
    // (not in single-art view: there a drag moves the board and a swipe goes to the next art)
    if (free && !focusRef.current.on && tree && freeCells?.has(id)) {
      gesture.current = {
        type: handle ? "resize" : "move", id, x0: e.clientX, y0: e.clientY, corner: handle?.dataset.corner ?? "br",
        base: tree, start: freeCells.get(id), moved: false, latest: null, threshold,
      };
      // a finger held on an art shows its four grips; letting go then does not zoom in
      if (e.pointerType === "touch" && !handle) {
        const pressed = press.current;
        longPress.current = setTimeout(() => {
          if (press.current !== pressed || gesture.current?.moved) return;
          pressed.long = true;
          navigator.vibrate?.(12);
          showGrips(id);
          onGripsShown?.();
        }, LONG_PRESS_MS);
      }
      if (!handle) {
        const el = els.current.get(id);
        el.style.setProperty("--z", view.get().z);
        el.style.zIndex = 30;
      }
      hideHoverChrome();
    }
  }

  // while pressing, the outline and name tag get out of the way
  function hideHoverChrome() {
    const o = overlay.current;
    hover.current = { id: null, touch: false };   // so the next mouse move shows them again
    o.hover?.classList.remove("on");
    o.tag?.classList.remove("on");
    eachHandle((el) => el.classList.remove("on"));
  }

  function onPointerMove(e) {
    if (view.movePan(e)) return;
    const p = press.current;
    if (p && !p.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) >= p.threshold && !gesture.current) {
      // pressing an art that can't be dragged (locked arrangement): dragging it moves the board
      p.moved = true;
      press.current = null;
      view.startPan({ clientX: p.x0, clientY: p.y0, pointerId: e.pointerId });
      view.movePan(e);
      return;
    }
    const g = gesture.current;
    if (g) {
      g.pointer = { x: e.clientX, y: e.clientY };
      // The layout search is expensive with many arts: pointer moves only remember where the
      // pointer is, and the layout is worked out at most once per frame.
      if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; step(); });
      return;
    }
    if (e.pointerType === "touch") return;
    const handle = e.target.closest?.(".resize-handle");
    const tileEl = e.target.closest?.(".art-tile");
    setHover(tileEl ? tileEl.dataset.id : handle ? hover.current.id : null, e);
  }

  function step(final = false) {
    const g = gesture.current;
    if (!g || !g.pointer) return;
    const { w: W, h: H } = sizeRef.current;
    const z = view.get().z;
    void final;   // previews are exact now (no settling to abandon), so a frame and the drop agree
    // Where the saved layout sits on this window shape; drags and resizes stay inside it so the
    // committed home rect can never land in the letterbox margin.
    const band = refitBand(homeRatio, ratio);
    const dx = g.pointer.x - g.x0, dy = g.pointer.y - g.y0;
    const snap = SNAP_PX / (z * H);   // in board heights

    if (g.type === "move") {
      if (!g.moved && Math.hypot(dx, dy) < g.threshold) return;
      if (!g.moved) eachHandle((el) => el.classList.remove("on"));
      g.moved = true;
      if (!g.moveCtx || g.moveCtx.ratio !== ratio || g.ctxHomeRatio !== homeRatio) {
        g.moveCtx = prepareMove(g.base, g.id, ratio, band);
        g.ctxHomeRatio = homeRatio;
      }
      // where the art's centre is now, so it doesn't jump when you grab it near a corner
      const point = { u: g.start.x + g.start.w / 2 + dx / (W * z), v: g.start.y + g.start.h / 2 + dy / (H * z) };
      const result = g.moveCtx.step(point, snap);
      g.rect = result.rect;
      g.valid = result.valid;
      // the tile follows the pointer itself; locked neighbours never move
      const start = geom.current.get(g.id) ?? targetsRef.current.get(g.id);
      if (!g.origin) g.origin = start;
      const el = els.current.get(g.id);
      const at = { ...g.origin, x: g.origin.x + dx / z, y: g.origin.y + dy / z };
      if (band) {
        at.x = Math.min(Math.max(at.x, band.offX * W), (band.offX + band.scaleX) * W - g.origin.w);
        at.y = Math.min(Math.max(at.y, band.offY * H), (band.offY + band.scale) * H - g.origin.h);
      }
      el.style.transform = `translate(${at.x}px, ${at.y}px)`;
      geom.current.set(g.id, at);
      sessionRef.current.paintChrome({ id: g.id, kind: "move", guides: result.guides, ratio, valid: result.valid, rect: result.rect });
    } else {
      // Scale the art itself (its own proportions, as drawn inside the cell), so the cell it is
      // given fits it with as little empty space around it as possible.
      const aspect = aspects.get(g.id) || 1;
      const visW = Math.min(g.start.w, (g.start.h * aspect) / ratio);
      const visH = (visW * ratio) / aspect;
      const sx = g.corner.includes("l") ? -1 : 1, sy = g.corner.includes("t") ? -1 : 1;   // dragging a left / top corner outwards moves it the other way
      const k = ((sx * dx) / (visW * W * z) + (sy * dy) / (visH * H * z)) / 2;
      const scale = Math.max(0.05, 1 + k);
      g.moved = true;
      if (!g.resizeCtx || g.resizeCtx.ratio !== ratio || g.ctxHomeRatio !== homeRatio) {
        g.resizeCtx = prepareResize(g.base, g.id, g.corner, ratio, band);
        g.ctxHomeRatio = homeRatio;
      }
      const result = g.resizeCtx.step(visW * scale, visH * scale, snap);
      g.rect = result.rect;
      g.valid = result.valid;
      sessionRef.current.paintRect({ id: g.id, kind: "resize", guides: result.guides, ratio, valid: result.valid, rect: result.rect });
    }
  }

  // In single-art view a quick flick of a finger goes to the neighbouring art in that direction
  // (the touch version of the arrow keys). If there is none, the view springs back to the art.
  function swipe(e) {
    const s0 = touchStart.current;
    touchStart.current = null;
    if (!s0 || e.pointerType !== "touch" || !focusRef.current.on) return false;
    const dx = e.clientX - s0.x, dy = e.clientY - s0.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 50 || performance.now() - s0.t > 600) return false;
    const dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "right" : "left") : (dy < 0 ? "down" : "up");
    if (!selectByKey(dir)) zoomToArt(focusRef.current.id);
    return true;
  }

  function onPointerUp(e) {
    clearTimeout(longPress.current);
    const swiped = view.isPanning() && swipe(e);
    view.endPan();
    stopFrame();
    step(true);             // apply the final pointer position before letting go (exact, unbudgeted)
    const g = gesture.current, p = press.current;
    const ep = emptyPress.current;
    gesture.current = null;
    press.current = null;
    emptyPress.current = null;
    if (g) {
      dropTile(g);
      let tree = null;
      if (g.moved && g.valid !== false) {
        if (g.type === "move" && g.moveCtx) tree = g.moveCtx.treeFor(g.rect);
        else if (g.type === "resize" && g.resizeCtx) tree = g.resizeCtx.treeFor(g.rect);
      }
      const committed = !!(tree && tree !== g.base);
      sessionRef.current.end({ keep: committed });
      if (committed) onCommit(tree, { id: g.id, type: g.type });
    }
    // pressed and let go without moving: that is a click on the art
    if (p && !p.moved && !p.resize && !p.long && !g?.moved && !swiped) {
      selectedRef.current = p.id;
      onSelect(p.id);
      zoomToArt(p.id);
      if (e.pointerType === "touch") setHover(p.id, null, true);
    }
    // pressed empty space and let go without panning: a click on the board clears the selection
    if (ep && !g?.moved && !swiped && Math.hypot(e.clientX - ep.x0, e.clientY - ep.y0) < ep.threshold) {
      selectedRef.current = null;
      onSelect(null);
    }
    if (grips.current !== null) showGrips(grips.current);   // the grips come back after a drag or resize
    if (e.pointerType !== "touch") onPointerMove(e);   // refresh what is under the mouse
  }

  function onPointerCancel() {
    clearTimeout(longPress.current);
    view.endPan();
    press.current = null;
    emptyPress.current = null;
    cancelGesture();
  }

  // ---- what the dragged art will do (the ghost and guides are moved by DragSession, not here)
  const classes = ["board", `mode-${mode}`];
  if (ctrlHeld) classes.push("pan-mode");
  if (showChanges) classes.push("showing-changes");

  // The overlay and grip refs are filled once and reused: `OverlayLayer` puts one callback on each
  // element, so a re-render must not hand it a new function (React would detach and re-attach every
  // ref, and a guide sync landing in that window would find an empty slot).
  const setOverlay = useMemo(() => ({
    hover: (el) => { overlay.current.hover = el; },
    select: (el) => { overlay.current.select = el; },
    tag: (el) => { overlay.current.tag = el; },
  }), []);
  const setHandle = useMemo(() => ({
    tl: (el) => { overlay.current.handles.tl = el; },
    tr: (el) => { overlay.current.handles.tr = el; },
    bl: (el) => { overlay.current.handles.bl = el; },
    br: (el) => { overlay.current.handles.br = el; },
  }), []);
  const setGuide = useMemo(
    () => Array.from({ length: GUIDE_POOL }, (_, i) => (el) => { guideRefs.current[i] = el; }),
    [],
  );

  return (
    <div className="board-wrap">
      <div
        className={classes.join(" ")}
        ref={boardRef}
        data-renders={renders.current}
        onPointerDownCapture={view.trackDown}
        onPointerMoveCapture={view.trackMove}
        onPointerUpCapture={view.trackUp}
        onPointerCancelCapture={view.trackUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={hideHover}
        onDoubleClick={(e) => { if (!e.target.closest(".art-tile")) { if (onDoubleClickEmpty?.()) return; if (view.get().z > 1.001) glideTo(WHOLE_BOARD); } }}
        onContextMenu={(e) => {
          const tile = e.target.closest?.(".art-tile");
          e.preventDefault();
          if (tile && onArtContextMenu) onArtContextMenu(tile.dataset.id, e.clientX, e.clientY);
        }}
        tabIndex={0}
        role="listbox"
        aria-label="Board"
        aria-activedescendant={selectedId ? `art-${selectedId}` : undefined}
      >
        <div className="board-view" ref={viewRef}>
          <TileLayer
            arts={arts}
            tracked={tracked}
            changedIds={changedIds}
            flash={flash}
            showChanges={showChanges}
            selectedId={selectedId}
            register={register}
            ghost={ghostRef}
            view={view}
          />
        </div>

        <OverlayLayer setOverlay={setOverlay} setHandle={setHandle} setGuide={setGuide} guideCount={GUIDE_POOL} />

      </div>

      {/* Outside the listbox .board: a focusable button must not be an owned
          element hidden with aria-hidden (clicking it would strand focus). */}
      <button
        ref={badgeRef}
        className="zoom-reset"
        aria-label="Show whole board"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => glideTo(WHOLE_BOARD)}
        tabIndex={-1}
      />

      {arts.length === 0 && <EmptyState onAdd={onAdd} hints={firstRun} />}

    </div>
  );
}

export default memo(Board);
