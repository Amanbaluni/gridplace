import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ArtTile from "./ArtTile.jsx";
import { PlusIcon } from "./Icons.jsx";
import { useCanvasView } from "../hooks/useCanvasView.js";
import { BOARD_RATIO, aspectMap, computeRects, fitRect, moveLeafSmart, resizeLeafSmart } from "../utils/layout.js";
import { arrange } from "../utils/arrangements.js";
import { holdWork } from "../utils/workQueue.js";
import { openLayer } from "../utils/backStack.js";
import { WHOLE_BOARD, clampView, fitView, isNearScreen, mixViews } from "../utils/viewMath.js";

const DRAG_THRESHOLD = 4;     // pixels a press has to move before it counts as a drag
const TOUCH_THRESHOLD = 10;
const SNAP_PX = 9;            // how close (on screen) an edge has to be to stick to another
const CULL_MARGIN = 0.4;      // arts this far (in window sizes) outside the window are still kept, so fast panning never shows gaps
const FLIP_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const MODE_MS = 520, LAYOUT_MS = 340, DRAG_MS = 190;   // how long arts take to glide to a new place

const CORNERS = ["tl", "tr", "bl", "br"];   // top-left, top-right, bottom-left, bottom-right: each can resize the art
const LONG_PRESS_MS = 450;    // a finger held this long on an art (free layout) shows its resize grips

const sameRect = (a, b) => a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// The board is a fixed window onto a bigger, zoomable board. Four arrangements:
//   grid / sorted / collage   worked out from the arts alone, locked (no drag or resize)
//   free                      the layout you make yourself (`tree`); drag and resize arts
// Performance notes:
//  * pan and zoom are written straight to the DOM (see useCanvasView), React never sees them
//  * arts far off screen are hidden, so only what you can see (plus a margin) is drawn
//  * every art's size and place is set from here, and changes glide with transform animations
//    (they run on the GPU), so nothing re-renders or re-layouts while arts move

function Board({ arts, tree, mode, ratio, seed, highlightedId, showChanges, focus, sortBy, onSelect, onCommit, onAdd, onBoardPress }) {
  const boardRef = useRef(null);   // the window onto the board: fixed size, never transformed
  const viewRef = useRef(null);    // the board itself: moved and scaled
  const sizeRef = useRef({ w: window.innerWidth, h: window.innerHeight });
  const [size, setSize] = useState(sizeRef.current);
  const [live, setLive] = useState(null);   // while dragging / resizing: { tree, dragId, resizeId, guides }

  const els = useRef(new Map());       // id -> tile element
  const geom = useRef(new Map());      // id -> the rectangle each tile has been given (board pixels)
  const anims = useRef(new Map());     // id -> running glide animation
  const targetsRef = useRef(new Map());
  const gesture = useRef(null);        // a drag or resize of an art (free mode)
  const touchStart = useRef(null);     // where and when a finger went down, to tell a swipe from a slow drag
  const press = useRef(null);          // a press on an art that may turn out to be a click
  const frame = useRef(0);
  const hover = useRef({ id: null });
  const overlay = useRef({});          // outline / handle / name tag elements
  const badgeRef = useRef(null);
  const badgeTimer = useRef(0);
  const flashRef = useRef(null);
  const flashTimer = useRef(0);
  const focusRef = useRef({ id: null, on: false, hold: false, shownId: null });
  const refocus = useRef(null);        // after the window changes shape: { id, until } the art to keep in view
  const backLayer = useRef(null);      // while zoomed in: removes the Back-button layer again
  const leaving = useRef(null);        // while Back is zooming out: { z } of the latest frame
  const grips = useRef(null);          // touch screens: the art whose resize grips are showing
  const longPress = useRef(0);
  const liveRef = useRef(null);
  liveRef.current = live;

  const artById = useMemo(() => new Map(arts.map((a) => [a._id, a])), [arts]);
  const artByIdRef = useRef(artById);   // the keyboard handler lives for the whole page, so it reads the arts through a ref
  artByIdRef.current = artById;
  const aspects = useMemo(() => aspectMap(arts), [arts]);
  const free = mode === "free";

  // ---- where everything goes
  const arranged = useMemo(() => (free ? null : arrange(mode, arts, ratio, seed, sortBy)), [free, mode, arts, ratio, seed, sortBy]);
  const shown = live ? live.tree : tree;
  const freeCells = useMemo(() => (free && shown ? computeRects(shown) : null), [free, shown]);
  const cells = free ? freeCells : arranged;

  // every art's rectangle in board pixels (the art's own shape inside its cell)
  const targets = useMemo(() => {
    const out = new Map();
    if (!cells) return out;
    for (const art of arts) {
      const cell = cells.get(art._id);
      if (!cell) continue;
      const r = fitRect(cell, art.width / art.height);
      out.set(art._id, { x: r.x * size.w, y: r.y * size.h, w: r.w * size.w, h: r.h * size.h });
    }
    return out;
  }, [arts, cells, size]);

  // ---- the view
  const view = useCanvasView({
    boardRef, viewRef, sizeRef,
    onChange: (v) => { holdWork(); cull(v); syncOverlays(v); syncFocus(v); syncBadge(v); syncBackLayer(v); },
    onPinchStart: () => {
      cancelGesture(); press.current = null; touchStart.current = null;
      clearTimeout(longPress.current);
      focusRef.current.id = null; focusRef.current.hold = false;   // a pinch leaves single-art view
      syncFocus(view.get());
    },
  });

  const register = useCallback((id, el) => {
    if (el) els.current.set(id, el);
    else { els.current.delete(id); geom.current.delete(id); anims.current.delete(id); }
  }, []);

  // Arts outside the window (plus a margin) are hidden: no painting, no compositing.
  // While the view is gliding nothing is hidden (that waits for the end), so an art never pops
  // in or out mid-flight: that popping was a source of stutter.
  function cull(v = view.get()) {
    const { w, h } = sizeRef.current;
    const margin = Math.max(w, h) * CULL_MARGIN;
    const gliding = view.isAnimating();
    for (const [id, el] of els.current) {
      const t = geom.current.get(id);
      if (!t) continue;
      const near = isNearScreen(t, v, w, h, margin);
      const hide = !near && !gliding && !anims.current.has(id) && id !== gesture.current?.id;
      if (hide !== el.hidden && (hide || near)) el.hidden = hide;
    }
  }

  // Before gliding from the current view to `target`, show every art that will pass through the
  // window on the way, so they are already painted when they arrive.
  function revealAlong(target) {
    const { w, h } = sizeRef.current;
    const from = view.get();
    const margin = Math.max(w, h) * 0.12;
    for (let i = 0; i <= 8; i++) {
      const v = mixViews(from, target, i / 8, w, h);
      for (const [id, el] of els.current) {
        const t = geom.current.get(id);
        if (t && el.hidden && isNearScreen(t, v, w, h, margin)) el.hidden = false;
      }
    }
  }

  // Arts that are about to come into view are shown first and the glide starts two frames later:
  // the browser's one-off cost of painting them lands while nothing is moving yet, instead of as
  // a hitch in the first frames of the glide. (Already gliding: just aim at the new place.)
  const glideToken = useRef(0);
  const glideTo = (target) => {
    focusRef.current.hold = false;
    revealAlong(target);
    const token = ++glideToken.current;
    if (view.isAnimating()) { view.animateTo(target); return; }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (token === glideToken.current) view.animateTo(target);
    }));
  };

  // The name shown on hover and in the single-art bar.
  function labelFor(id) {
    return artById.get(id)?.name ?? "";
  }

  // "Single art view": zoomed in on one art so that it fills most of the window. The other arts
  // are dimmed (CSS, from the data-focus flag and the is-focus class: two cheap writes, however many
  // arts there are) . Nothing else is drawn: use the arrow keys / swipe for neighbours, Esc / pinch to zoom out.
  function syncFocus(v) {
    const f = focusRef.current, board = boardRef.current;
    if (!board) return;
    // back at the whole board: forget the art, so zooming by hand later can't switch this view on again
    if (v.z <= 1.001 && !f.hold) f.id = null;
    let on = false;
    if (f.id && v.z > 1.001) {
      if (f.hold && view.isAnimating()) on = true;    // on the way to that art
      else {
        f.hold = false;
        const r = screenRect(f.id, v), { w, h } = sizeRef.current;
        on = !!r && (r.w >= w * 0.55 || r.h >= h * 0.55) && r.x + r.w / 2 > 0 && r.x + r.w / 2 < w && r.y + r.h / 2 > 0 && r.y + r.h / 2 < h;
      }
    }
    if (on === f.on && (!on || f.id === f.shownId)) return;
    if (f.shownId && f.shownId !== f.id) els.current.get(f.shownId)?.classList.remove("is-focus");
    els.current.get(f.id)?.classList.toggle("is-focus", on);
    f.shownId = on ? f.id : null;
    f.on = on;
    board.toggleAttribute("data-focus", on);
    if (on) {
      eachHandle((el) => el.classList.remove("on"));
      if (hover.current.id !== f.id) hideHoverChrome();   // the outline of an art that is now dimmed
    }
  }

  // Zoomed in, the Back button (a phone's or the browser's) zooms out instead of leaving the page.
  function syncBackLayer(v) {
    const zoomed = v.z > 1.001;
    const out = leaving.current;
    if (!zoomed || (out && v.z > out.z)) leaving.current = null;   // arrived, or zooming in again
    else if (out) out.z = v.z;
    if (zoomed && !backLayer.current && !leaving.current) {
      backLayer.current = openLayer(() => {
        backLayer.current = null;   // Back has used up this layer: the next zoom needs a new one
        leaving.current = { z: view.get().z };   // but not while still gliding out
        glideTo(WHOLE_BOARD);
      });
    } else if (!zoomed && backLayer.current) { backLayer.current(); backLayer.current = null; }
  }

  // The zoom level shows for a moment whenever it changes, then fades away on its own so nothing is
  // left sitting on the board. Clicking it (while it shows) zooms back out.
  function syncBadge(v) {
    const badge = badgeRef.current, board = boardRef.current;
    if (!badge || !board) return;
    const zoomed = v.z > 1.001;
    if (zoomed) board.dataset.zoomed = "1"; else delete board.dataset.zoomed;
    const text = `${Math.round(v.z * 100)}%`;
    if (zoomed && badge.textContent !== text) {
      badge.textContent = text;
      badge.classList.add("on");
      clearTimeout(badgeTimer.current);
      badgeTimer.current = setTimeout(() => badge.classList.remove("on"), 1600);
    }
    if (!zoomed) { clearTimeout(badgeTimer.current); badge.classList.remove("on"); badge.textContent = ""; }
  }

  // An art's name, shown for a moment at the top (keyboard moves, list picks, zooming in). It fades by itself.
  function flashName(id) {
    const el = flashRef.current, name = artByIdRef.current.get(id)?.name;
    if (!el || !name) return;
    el.textContent = name;
    el.classList.add("on");
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => el.classList.remove("on"), 1500);
  }

  // ---- giving every tile its size and place
  // The tile's box is set to its FINAL size and place at once. If it was somewhere else a moment
  // ago, a transform animation makes it look like it is still there and glides it over (the
  // "FLIP" trick), so no layout happens while it moves. An animation that is interrupted carries
  // on from wherever the tile visibly is.
  function applyGeometry(animate, duration) {
    const lv = liveRef.current;
    const g = geom.current, running = anims.current;
    const v = view.get(), { w: W, h: H } = sizeRef.current;
    const margin = Math.max(W, H) * CULL_MARGIN;

    const visual = new Map();   // read everything first, then write, so the browser never recalculates in between
    if (animate) {
      for (const id of running.keys()) {
        const el = els.current.get(id), prev = g.get(id);
        if (!el || !prev) continue;
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
        visual.set(id, { x: m.e, y: m.f, w: prev.w * m.a, h: prev.h * m.d });
      }
    }

    for (const [id, el] of els.current) {
      const t = targets.get(id);
      if (!t || id === lv?.dragId) continue;   // the art being dragged follows the pointer instead
      const prev = g.get(id);
      if (sameRect(prev, t)) continue;
      running.get(id)?.cancel();
      running.delete(id);
      el.style.width = `${t.w}px`;
      el.style.height = `${t.h}px`;
      el.style.transform = `translate(${t.x}px, ${t.y}px)`;
      g.set(id, t);
      if (!animate || !prev || id === lv?.resizeId) continue;
      if (!isNearScreen(prev, v, W, H, margin) && !isNearScreen(t, v, W, H, margin)) continue;
      const from = visual.get(id) ?? prev;
      const anim = el.animate(
        [
          { transform: `translate(${from.x}px, ${from.y}px) scale(${from.w / t.w}, ${from.h / t.h})` },
          { transform: `translate(${t.x}px, ${t.y}px) scale(1, 1)` },
        ],
        { duration, easing: FLIP_EASE },
      );
      running.set(id, anim);
      anim.onfinish = anim.oncancel = () => {
        if (running.get(id) === anim) { running.delete(id); cull(); syncOverlays(); }
      };
    }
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
    applyGeometry(!resized, modeChanged ? MODE_MS : dragging ? DRAG_MS : LAYOUT_MS);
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

  // the window changed size: keep the view legal
  useEffect(() => {
    const el = boardRef.current;
    const observer = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width), h = Math.round(entry.contentRect.height);
      if (!w || !h || (w === sizeRef.current.w && h === sizeRef.current.h)) return;
      // single-art view: remember which art, so it is brought back into view once the arts have been rearranged
      if (focusRef.current.on && focusRef.current.id) refocus.current = { id: focusRef.current.id, until: performance.now() + 800 };
      sizeRef.current = { w, h };
      view.set(clampView(view.get(), w, h));
      setSize({ w, h });
    });
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- zooming to an art
  const zoomToArt = useCallback((id) => {
    const t = targetsRef.current.get(id);
    if (!t) return;
    const { w, h } = sizeRef.current;
    leaving.current = null;
    glideTo(fitView(t, w, h));
    focusRef.current.id = id;       // dim the others from the moment the zoom starts
    focusRef.current.hold = true;
    flashName(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (focus) { selectedRef.current = focus.id; zoomToArt(focus.id); }
  }, [focus, zoomToArt]);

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
      const r = screenRect(o.selectId, v);
      if (r) place(o.select, r);
      // resizing a big outline on every frame of a glide is wasted work: it shows once the view settles
      o.select.classList.toggle("gliding", view.isAnimating());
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
        if (id) o.tag.textContent = labelFor(id);
      }
      if (id) syncOverlays();
    }
    if (id && !touch && e && o.tag) {
      const box = boardRef.current.getBoundingClientRect();
      const tw = o.tag.offsetWidth, th = o.tag.offsetHeight;
      let x = e.clientX - box.left + 14, y = e.clientY - box.top + 18;
      if (x + tw > box.width - 8) x = e.clientX - box.left - tw - 14;
      if (y + th > box.height - 8) y = e.clientY - box.top - th - 14;
      o.tag.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
    }
  }

  const hideHover = () => { if (grips.current === null) setHover(null, null); };

  // the yellow outline of the selected art: shown, then it fades out by itself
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
    if (gesture.current) dropTile(gesture.current);
    gesture.current = null;
    if (liveRef.current) setLive(null);
  }

  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    clearTimeout(badgeTimer.current);
    clearTimeout(flashTimer.current);
    backLayer.current?.();
  }, []);

  // ---- keyboard
  // Tab / Shift+Tab step through the arts in reading order; the arrow keys and WASD jump to the
  // nearest art in that direction; Enter zooms to the selected art. When the view is already
  // zoomed in, moving to another art carries the zoom along. Esc abandons a drag or zooms out.
  const selectedRef = useRef(null);

  function readingOrder() {
    const band = sizeRef.current.h * 0.12;   // arts whose middles are within a band of each other count as one row
    const row = (t) => Math.floor((t.y + t.h / 2) / band);
    return [...targetsRef.current]
      .sort(([, p], [, q]) => row(p) - row(q) || p.x - q.x)
      .map(([id]) => id);
  }

  function nearestInDirection(id, dir) {
    const targets = targetsRef.current, from = targets.get(id);
    if (!from) return null;
    const cx = from.x + from.w / 2, cy = from.y + from.h / 2;
    const horizontal = dir === "left" || dir === "right";
    let best = null, bestScore = Infinity;
    for (const strict of [true, false]) {   // first only arts roughly ahead, then anything on that side
      for (const [other, t] of targets) {
        if (other === id) continue;
        const dx = t.x + t.w / 2 - cx, dy = t.y + t.h / 2 - cy;
        const along = dir === "right" ? dx : dir === "left" ? -dx : dir === "down" ? dy : -dy;
        const across = Math.abs(horizontal ? dy : dx);
        if (along <= 1 || (strict && across > along * 1.5)) continue;
        const score = along + across * 2;
        if (score < bestScore) { bestScore = score; best = other; }
      }
      if (best) break;
    }
    return best;
  }

  function selectByKey(dir) {
    const order = readingOrder();
    if (!order.length) return false;
    let current = focusRef.current.on ? focusRef.current.id : selectedRef.current;
    if (!targetsRef.current.has(current)) current = null;
    let next;
    if (!current) next = dir === "prev" || dir === "left" || dir === "up" ? order[order.length - 1] : order[0];
    else if (dir === "next" || dir === "prev") {
      const i = order.indexOf(current) + (dir === "next" ? 1 : -1);
      next = order[(i + order.length) % order.length];
    } else next = nearestInDirection(current, dir);
    if (!next) return false;
    selectedRef.current = next;
    onSelect(next);                                    // the yellow outline
    if (view.get().z > 1.001) zoomToArt(next);         // already zoomed in: stay zoomed in, on the new art
    else flashName(next);
    return true;
  }

  const KEY_DIRECTIONS = {
    arrowleft: "left", a: "left", arrowright: "right", d: "right",
    arrowup: "up", w: "up", arrowdown: "down", s: "down",
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        if (document.querySelector(".modal-backdrop, .panel.open")) return;   // those close themselves first
        if (gesture.current) cancelGesture();
        else if (view.get().z > 1.001) glideTo(WHOLE_BOARD);
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      // leave typing, dialogs, and the buttons / list around the board to the browser
      if (e.target.closest?.("input, textarea, select, [contenteditable], .modal, .dock-zone, .panel")) return;
      if (document.querySelector(".modal-backdrop")) return;
      if (e.key === "Tab") {
        // Tab steps through the arts only while the board itself has the keyboard; at the first or last
        // art it carries on to the tools, so they stay reachable without a mouse.
        if (e.target !== boardRef.current) return;
        const order = readingOrder(), at = order.indexOf(selectedRef.current);
        if (e.shiftKey ? at === 0 : at === order.length - 1) return;
        e.preventDefault();
        selectByKey(e.shiftKey ? "prev" : "next");
      } else if (e.key === "Enter") {
        if (!targetsRef.current.has(selectedRef.current)) return;
        e.preventDefault();
        onSelect(selectedRef.current);
        zoomToArt(selectedRef.current);
      } else if (KEY_DIRECTIONS[e.key.toLowerCase()]) {
        e.preventDefault();
        selectByKey(KEY_DIRECTIONS[e.key.toLowerCase()]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onSelect]);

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
    touchStart.current = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
    const target = e.target;
    if (target.closest(".empty-add")) return;   // a real button: leave it alone
    if (onBoardPress()) {   // this press closed the dock: it may move the board, but never picks an art
      e.preventDefault();
      view.startPan(e);
      press.current = null;
      touchStart.current = null;
      return;
    }
    leaving.current = null;   // a new touch or click takes over from a zoom-out in progress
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

  function step() {
    const g = gesture.current;
    if (!g || !g.pointer) return;
    const { w: W, h: H } = sizeRef.current;
    const z = view.get().z;
    const dx = g.pointer.x - g.x0, dy = g.pointer.y - g.y0;
    const snap = SNAP_PX / (z * H);   // in board heights

    if (g.type === "move") {
      if (!g.moved && Math.hypot(dx, dy) < g.threshold) return;
      if (!g.moved) eachHandle((el) => el.classList.remove("on"));
      g.moved = true;
      // where the art's centre is now, so it doesn't jump when you grab it near a corner
      const point = { u: g.start.x + g.start.w / 2 + dx / (W * z), v: g.start.y + g.start.h / 2 + dy / (H * z) };
      const result = moveLeafSmart(g.base, g.id, point, snap);
      g.latest = result.tree;
      // the tile follows the pointer itself; everything else glides to make room
      const start = geom.current.get(g.id) ?? targetsRef.current.get(g.id);
      if (!g.origin) g.origin = start;
      const el = els.current.get(g.id);
      const at = { ...g.origin, x: g.origin.x + dx / z, y: g.origin.y + dy / z };
      el.style.transform = `translate(${at.x}px, ${at.y}px)`;
      geom.current.set(g.id, at);
      syncOverlays();
      setLive({ tree: result.tree, dragId: g.id, guides: result.guides });
    } else {
      // Scale the art itself (its own proportions, as drawn inside the cell), so the cell it is
      // given fits it with as little empty space around it as possible.
      const aspect = aspects.get(g.id) || 1;
      const visW = Math.min(g.start.w, (g.start.h * aspect) / BOARD_RATIO);
      const visH = (visW * BOARD_RATIO) / aspect;
      const sx = g.corner.includes("l") ? -1 : 1, sy = g.corner.includes("t") ? -1 : 1;   // dragging a left / top corner outwards moves it the other way
      const k = ((sx * dx) / (visW * W * z) + (sy * dy) / (visH * H * z)) / 2;
      const scale = Math.max(0.05, 1 + k);
      g.moved = true;
      const result = resizeLeafSmart(g.base, g.id, visW * scale, visH * scale, snap, g.corner);
      g.latest = result.tree;
      setLive({ tree: result.tree, resizeId: g.id, guides: result.guides });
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
    step();                 // apply the final pointer position before letting go
    const g = gesture.current, p = press.current;
    gesture.current = null;
    press.current = null;
    if (g) {
      dropTile(g);
      setLive(null);
      if (g.moved && g.latest && g.latest !== g.base) onCommit(g.latest, { id: g.id, type: g.type });
    }
    // pressed and let go without moving: that is a click on the art
    if (p && !p.moved && !p.resize && !p.long && !g?.moved && !swiped) {
      selectedRef.current = p.id;
      onSelect(p.id);
      zoomToArt(p.id);
      if (e.pointerType === "touch") setHover(p.id, null, true);
    }
    if (grips.current !== null) showGrips(grips.current);   // the grips come back after a drag or resize
    if (e.pointerType !== "touch") onPointerMove(e);   // refresh what is under the mouse
  }

  function onPointerCancel() {
    clearTimeout(longPress.current);
    view.endPan();
    press.current = null;
    cancelGesture();
  }

  // ---- what the dragged art will do
  const dragCell = live?.dragId ? targets.get(live.dragId) : null;
  const guides = live?.guides ?? [];
  const v0 = view.get();
  const classes = ["board", `mode-${mode}`];
  if (ctrlHeld) classes.push("pan-mode");

  const setOverlay = (key) => (el) => { overlay.current[key] = el; };
  const setHandle = (corner) => (el) => { overlay.current.handles = { ...overlay.current.handles, [corner]: el }; };

  return (
    <div className="board-wrap">
      <div
        className={classes.join(" ")}
        ref={boardRef}
        onPointerDownCapture={view.trackDown}
        onPointerMoveCapture={view.trackMove}
        onPointerUpCapture={view.trackUp}
        onPointerCancelCapture={view.trackUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={hideHover}
        onDoubleClick={(e) => { if (!e.target.closest(".art-tile") && view.get().z > 1.001) glideTo(WHOLE_BOARD); }}
        onContextMenu={(e) => e.preventDefault()}
        tabIndex={0}
        aria-label="Board"
      >
        <div className="board-view" ref={viewRef}>
          {arts.map((art) => (
            <ArtTile
              key={art._id}
              art={art}
              showChanges={showChanges}
              dragging={live?.dragId === art._id}
              resizing={live?.resizeId === art._id}
              register={register}
            />
          ))}
          {/* In single-art view this darkens everything but the art in focus: one element that fades,
              instead of fading every tile. */}
          <div className="focus-scrim" style={{ left: -size.w, top: -size.h, width: size.w * 3, height: size.h * 3 }} />
          {/* where the dragged art will land */}
          {dragCell && (
            <div
              className="art-ghost"
              style={{ transform: `translate(${dragCell.x}px, ${dragCell.y}px)`, width: dragCell.w, height: dragCell.h, "--z": v0.z }}
            />
          )}
        </div>

        {/* drawn on screen, not inside the zoomed board: always the same thin, sharp lines */}
        <div className="outline hover" ref={setOverlay("hover")} />
        <div className="outline select" ref={setOverlay("select")} />
        {CORNERS.map((c) => (
          <div key={c} className="resize-handle" data-corner={c} ref={setHandle(c)} aria-hidden="true" />
        ))}
        <div className="name-tag" ref={setOverlay("tag")} />
        {guides.map((gd, i) => {
          const x = BOARD_RATIO;
          const sx = (p) => ((p / x) * size.w) * v0.z + v0.tx, sy = (p) => p * size.h * v0.z + v0.ty;
          const style = gd.o === "v"
            ? { left: sx(gd.p), top: sy(gd.a), height: sy(gd.b) - sy(gd.a) }
            : { top: sy(gd.p), left: sx(gd.a), width: sx(gd.b) - sx(gd.a) };
          return <div key={`${gd.o}${i}`} className={`guide ${gd.o}`} style={style} />;
        })}

        {arts.length === 0 && (
          <div className="board-empty">
            <button className="empty-add" aria-label="Add art" onClick={onAdd}><PlusIcon /></button>
            <p><strong>Your board is empty</strong>Add a wplace art to pin it here.</p>
          </div>
        )}
      </div>

      <div className="name-flash" ref={flashRef} aria-live="polite" />
      <button ref={badgeRef} className="zoom-reset" aria-label="Show whole board" onClick={() => glideTo(WHOLE_BOARD)} />

    </div>
  );
}

export default memo(Board);