import { useEffect, useState } from "react";
import { MAX_ZOOM, WHOLE_BOARD, clamp, clampView, zoomAt } from "../utils/viewMath.js";
import { useLatest } from "./useLatest.js";

// The pan / zoom of the board. The view lives in a ref and is written straight onto the board's
// style once per animation frame, so zooming or moving around never makes React re-render
// anything, however many arts there are. `onChange(view)` is called after each write; the Board
// uses it to hide the arts that are far off screen.
//
// Mouse wheel zooms towards the pointer, dragging empty space pans, two fingers pinch and pan.
export function useCanvasView({ boardRef, viewRef, sizeRef, onChange, onPinchStart, onFocusWheelOut }) {
  const callbacks = useLatest({ onChange, onPinchStart, onFocusWheelOut });   // always the latest ones

  // the view only reads these refs later, from events and animation frames, never while rendering
  const [refs] = useState(() => ({ boardRef, viewRef, sizeRef, callbacks }));
  const [api] = useState(() => createView(refs));

  useEffect(() => {
    const el = boardRef.current;
    el.addEventListener("wheel", api.onWheel, { passive: false });   // React's onWheel can't preventDefault
    // a finger can lift over something outside the board: hear that too, or it would count forever
    window.addEventListener("pointerup", api.trackUp);
    window.addEventListener("pointercancel", api.trackUp);
    return () => {
      el.removeEventListener("wheel", api.onWheel);
      window.removeEventListener("pointerup", api.trackUp);
      window.removeEventListener("pointercancel", api.trackUp);
      api.dispose();
    };
  }, [boardRef, api]);

  return api;
}

function createView({ boardRef, viewRef, sizeRef, callbacks }) {
  const getBoard = () => boardRef.current;
  const getView = () => viewRef.current;
  const getSize = () => sizeRef.current;
  const getCallbacks = () => callbacks.current;
  let view = WHOLE_BOARD;
  let frame = 0;          // pending write
  let animFrame = 0;      // running zoom animation
  let spring = null;      // its state: { goal, target, v, last }
  let pan = null;
  let pinch = null;
  const touches = new Map();   // fingers on the board: pointerId -> { x, y }

  const size = () => getSize();

  function write() {
    frame = 0;
    const el = getView();
    if (el) {
      el.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`;
      el.style.setProperty("--z", view.z);   // zoom-compensated outline widths inside the board
    }
    // Dot-grid parallax: the board's dot background follows the pan (mod one cell).
    const board = getBoard();
    if (board) board.style.backgroundPosition = `${((view.tx % 20) + 20) % 20}px ${((view.ty % 20) + 20) % 20}px`;
    getCallbacks().onChange(view);
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(write); };
  const writeNow = () => { cancelAnimationFrame(frame); write(); };

  function cancelAnimation() {
    cancelAnimationFrame(animFrame);
    animFrame = 0;
    spring = null;
  }

  // Moves the view smoothly to `target` (not clamped: the caller knows what it is asking for).
  // It is a critically damped spring on the point at the middle of the window and on the log of
  // the zoom, not a fixed-length tween. That is what keeps quick successive moves smooth: when a
  // new target arrives mid-flight the speed carries over, so there is no stop-and-restart jerk.
  const OMEGA = 11;   // stiffness: about half a second to settle

  function animateTo(target) {
    const { w, h } = size();
    const goal = { cx: (w / 2 - target.tx) / target.z, cy: (h / 2 - target.ty) / target.z, lz: Math.log(target.z) };
    if (spring) { spring.goal = goal; spring.target = target; return; }   // already moving: just aim at the new place
    spring = { goal, target, v: [0, 0, 0], last: performance.now() };
    const tick = (now) => {
      if (!spring) return;
      const { w: W, h: H } = size();
      const dt = Math.min((now - spring.last) / 1000, 0.05);
      spring.last = now;
      const cur = { cx: (W / 2 - view.tx) / view.z, cy: (H / 2 - view.ty) / view.z, lz: Math.log(view.z) };
      const next = {};
      let settled = true;
      ["cx", "cy", "lz"].forEach((k, i) => {
        // distance in screen pixels, so "close enough" means the same thing for pan and zoom
        const x = cur[k] - spring.goal[k];
        const j = spring.v[i] + OMEGA * x, e = Math.exp(-OMEGA * dt);
        const nx = (x + j * dt) * e;
        spring.v[i] = (spring.v[i] - j * OMEGA * dt) * e;
        next[k] = spring.goal[k] + nx;
        const px = k === "lz" ? Math.abs(nx) * 400 : Math.abs(nx) * view.z, pv = k === "lz" ? Math.abs(spring.v[i]) * 400 : Math.abs(spring.v[i]) * view.z;
        if (px > 0.15 || pv > 0.5) settled = false;
      });
      if (settled) {
        view = spring.target;
        spring = null;
        animFrame = 0;
      } else {
        const z = Math.exp(next.lz);
        view = { z, tx: W / 2 - next.cx * z, ty: H / 2 - next.cy * z };
        animFrame = requestAnimationFrame(tick);
      }
      writeNow();
    };
    animFrame = requestAnimationFrame(tick);
  }

  function onWheel(e) {
    e.preventDefault();               // also stops Ctrl+scroll from zooming the whole page
    cancelAnimation();
    const box = getBoard().getBoundingClientRect();
    const { w, h } = size();
    let delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (e.ctrlKey) delta *= 4;        // a trackpad pinch arrives as small Ctrl + wheel steps
    // Window focus: wheeling out at fit exits focus mode instead of zooming past it.
    if (delta > 0 && view.z <= 1.001 && getCallbacks().onFocusWheelOut?.()) return;
    view = zoomAt(view, e.clientX - box.left, e.clientY - box.top, view.z * Math.exp(-delta * 0.0015), w, h);
    schedule();
  }

  // ---- dragging to move around
  function startPan(e) {
    cancelAnimation();
    getBoard().setPointerCapture(e.pointerId);
    pan = { x0: e.clientX, y0: e.clientY, view };
    getBoard().dataset.panning = "1";
  }

  function movePan(e) {
    if (!pan || pinch) return false;
    const { w, h } = size();
    view = clampView({ z: pan.view.z, tx: pan.view.tx + e.clientX - pan.x0, ty: pan.view.ty + e.clientY - pan.y0 }, w, h);
    schedule();
    return true;
  }

  function endPan() {
    if (!pan) return;
    pan = null;
    delete getBoard().dataset.panning;
  }

  // ---- two fingers: pinch to zoom and drag to pan at the same time. These run in the capture
  // phase so they see every finger, even one that landed on an art.
  const fingers = () => [...touches.values()];

  function pinchPoint() {
    const [a, b] = fingers();
    const box = getBoard().getBoundingClientRect();
    return {
      mx: (a.x + b.x) / 2 - box.left, my: (a.y + b.y) / 2 - box.top,
      d: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    };
  }

  function trackDown(e) {
    if (e.pointerType !== "touch") return;
    // the first finger of a new touch: anything still listed is a finger whose lift never reached us
    if (e.isPrimary) { touches.clear(); pinch = null; }
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size !== 2) return;
    cancelAnimation();
    getCallbacks().onPinchStart();   // a second finger turns whatever the first was doing into a pinch
    endPan();
    const p = pinchPoint();
    pinch = { d0: p.d, z0: view.z, wx: (p.mx - view.tx) / view.z, wy: (p.my - view.ty) / view.z };
  }

  function trackMove(e) {
    const t = touches.get(e.pointerId);
    if (!t) return;
    t.x = e.clientX;
    t.y = e.clientY;
    if (!pinch || touches.size < 2) return;
    const p = pinchPoint();
    const { w, h } = size();
    const z = clamp(pinch.z0 * (p.d / pinch.d0), 1, MAX_ZOOM);
    view = clampView({ z, tx: p.mx - pinch.wx * z, ty: p.my - pinch.wy * z }, w, h);   // that point stays between the fingers
    schedule();
  }

  function trackUp(e) {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
  }

  return {
    get: () => view,
    isPinching: () => !!pinch,
    isPanning: () => !!pan,
    isAnimating: () => !!spring,
    set(next) { cancelAnimation(); view = next; writeNow(); },
    animateTo,
    cancelAnimation,
    startPan, movePan, endPan,
    trackDown, trackMove, trackUp,
    onWheel,
    dispose() {
      cancelAnimationFrame(frame);
      cancelAnimation();
    },
  };
}