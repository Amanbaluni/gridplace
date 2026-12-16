import { useCallback, useRef } from "react";
import { useLatest } from "./useLatest.js";
import { isNearScreen, mixViews } from "../utils/viewMath.js";

const CULL_MARGIN = 0.4;      // arts this far (in window sizes) outside the window are still kept, so fast panning never shows gaps
const FLIP_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

const sameRect = (a, b) => a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// Owns the DOM side of the board: which tile elements exist, the rectangle each one has been given,
// the glide animations, and hiding arts that are far off screen. Nothing here re-renders React:
// positions are written straight to the elements, and movement runs on the compositor.
export function useTileGeometry({ view, sizeRef, targets, liveRef, gesture, syncOverlays }) {
  const els = useRef(new Map());       // id -> tile element
  const geom = useRef(new Map());      // id -> the rectangle each tile has been given (board pixels)
  const anims = useRef(new Map());     // id -> running glide animation
  const targetsRef = useRef(new Map());
  const latest = useLatest({ gesture, syncOverlays });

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
      const hide = !near && !gliding && !anims.current.has(id) && id !== latest.current.gesture.current?.id;
      if (hide !== el.hidden && (hide || near)) el.toggleAttribute("hidden", hide);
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
        if (t && el.hidden && isNearScreen(t, v, w, h, margin)) el.removeAttribute("hidden");
      }
    }
  }

  // ---- giving every tile its size and place
  // The tile's box is set to its FINAL size and place at once. If it was somewhere else a moment
  // ago, a transform animation makes it look like it is still there and glides it over (the
  // "FLIP" trick), so no layout happens while it moves. An animation that is interrupted carries
  // on from wherever the tile visibly is.
  function applyGeometry(animate, duration, override = null) {
    const lv = override ? override.live : liveRef.current;
    const layout = override ? override.targets : targets;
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
      const t = layout.get(id);
      if (!t || id === lv?.dragId) continue;   // the art being dragged follows the pointer instead
      const prev = g.get(id);
      if (sameRect(prev, t)) continue;
      // Sub-half-pixel moves during a glide are not worth restarting anything for: the stored
      // rect stays the drawn one, so the lag is bounded by the epsilon and the next larger move
      // (or the drop commit, which runs unanimated-exact) lands everything exactly.
      if (animate && prev && Math.abs(t.x - prev.x) < 0.5 && Math.abs(t.y - prev.y) < 0.5
        && Math.abs(t.w - prev.w) < 0.5 && Math.abs(t.h - prev.h) < 0.5) continue;
      const existing = running.get(id);
      if (!existing || !animate) {
        existing?.cancel();
        if (existing) running.delete(id);
      }
      el.style.setProperty("width", `${t.w}px`);
      el.style.setProperty("height", `${t.h}px`);
      el.style.setProperty("transform", `translate(${t.x}px, ${t.y}px)`);
      g.set(id, t);
      if (!animate || !prev || id === lv?.resizeId) continue;
      if (!isNearScreen(prev, v, W, H, margin) && !isNearScreen(t, v, W, H, margin)) continue;
      const from = visual.get(id) ?? prev;
      const keyframes = [
        { transform: `translate(${from.x}px, ${from.y}px) scale(${from.w / t.w}, ${from.h / t.h})` },
        { transform: `translate(${t.x}px, ${t.y}px) scale(1, 1)` },
      ];
      // Reuse a running glide instead of cancel+create per frame: repoint its keyframes at the new
      // target from wherever the tile visibly is and restart its clock. Same trajectory as a fresh
      // animation (from the computed visual position, full duration), without the object churn.
      if (existing) {
        existing.effect.setKeyframes(keyframes);
        if (existing.effect.getTiming().duration !== duration) existing.effect.updateTiming({ duration });
        existing.play();
        existing.currentTime = 0;
        continue;
      }
      const anim = el.animate(keyframes, { duration, easing: FLIP_EASE });
      running.set(id, anim);
      anim.onfinish = anim.oncancel = () => {
        if (running.get(id) === anim) {
          running.delete(id);
          cull();
          latest.current.syncOverlays();
        }
      };
    }
  }

  return { els, geom, anims, targetsRef, register, cull, revealAlong, applyGeometry };
}
