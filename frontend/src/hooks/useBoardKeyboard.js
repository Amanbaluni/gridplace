import { useEffect, useRef } from "react";
import { WHOLE_BOARD } from "../utils/viewMath.js";
import { useLatest } from "./useLatest.js";

// Keyboard navigation for the board. Tab / Shift+Tab step through the arts in reading order; the
// arrow keys and WASD jump to the nearest art in that direction; Enter zooms into the selected art.
// Space grabs the selected art (free layout): arrows then move it, Shift+arrows resize it, [ ]
// cycle the resize corner, PageUp/PageDown repeat the last step fivefold, Space/Enter drops it as
// one commit and Esc cancels — the pointer drag's exact counterpart, through the same engine.
// When the view is already zoomed in, moving to another art carries the zoom along. Esc abandons a
// drag or zooms out (open dialogs and panels are closed before this handler sees Esc, see
// utils/backStack.js). The handler is registered once and reads everything through `latest`, so a
// board with many arts does not re-bind it on every render.
export function useBoardKeyboard({
  boardRef, targetsRef, sizeRef, view, focusRef,
  onSelect, zoomToArt, flashName, glideTo, syncFocus, cancelGesture, hasGesture,
  isGrabbed, grabToggle, grabStep, grabCycle, grabDrop, grabCancel,
}) {
  const selectedRef = useRef(null);   // the art the keyboard is on, even when nothing is highlighted any more
  const latest = useLatest({
    boardRef, targetsRef, sizeRef, view, focusRef,
    onSelect, zoomToArt, flashName, glideTo, syncFocus, cancelGesture, hasGesture,
    isGrabbed, grabToggle, grabStep, grabCycle, grabDrop, grabCancel,
    readingOrder, nearestInDirection, selectByKey,
  });

  function readingOrder() {
    const { sizeRef, targetsRef } = latest.current;
    const band = sizeRef.current.h * 0.12;   // arts whose middles are within a band of each other count as one row
    const row = (t) => Math.floor((t.y + t.h / 2) / band);
    return [...targetsRef.current]
      .sort(([, p], [, q]) => row(p) - row(q) || p.x - q.x)
      .map(([id]) => id);
  }

  function nearestInDirection(id, dir) {
    const targets = latest.current.targetsRef.current, from = targets.get(id);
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
    const { targetsRef, view, focusRef, onSelect, zoomToArt, flashName } = latest.current;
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
    onSelect(next);                                    // the accent outline
    if (view.get().z > 1.001) zoomToArt(next);         // already zoomed in: stay zoomed in, on the new art
    else flashName(next);
    return true;
  }

  useEffect(() => {
    const onKey = (e) => {
      const a = latest.current;
      if (e.key === "Escape") {
        if (a.isGrabbed()) a.grabCancel();
        else if (a.hasGesture()) a.cancelGesture();
        else if (a.focusRef?.current?.id) {
          // Focused art exits even at zoom 1 (full-size art): forget it first,
          // or the dominance check in syncFocus would immediately re-focus it.
          a.focusRef.current.id = null;
          a.focusRef.current.hold = false;
          a.glideTo(WHOLE_BOARD);
          a.syncFocus?.();
        }
        else if (a.view.get().z > 1.001) a.glideTo(WHOLE_BOARD);
        return;
      }
      // While an art is grabbed (Space), the board owns the keys: arrows move it (Shift resizes),
      // [ ] cycle the resize corner, PageUp/PageDown repeat the last step fivefold, Space/Enter
      // drops it. Anything else is swallowed so Tab cannot silently abandon the grab.
      if (a.isGrabbed()) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const dir = KEY_DIRECTIONS[e.key.toLowerCase()];
        if (dir) { e.preventDefault(); a.grabStep(dir, e.shiftKey, 0); }
        else if (e.key === "PageDown") { e.preventDefault(); a.grabStep(null, false, 1); }
        else if (e.key === "PageUp") { e.preventDefault(); a.grabStep(null, false, -1); }
        else if (e.key === "[") a.grabCycle(-1);
        else if (e.key === "]") a.grabCycle(1);
        else if (e.key === " " || e.key === "Enter") { e.preventDefault(); a.grabDrop(); }
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      // Leave typing, dialogs and every control around the board to the browser. `button, a` matter
      // most: once an art has been picked, Enter used to be swallowed by the zoom and the question in
      // the status rail (or a failing save's Export/Retry) could not be answered from the keyboard.
      if (e.target.closest?.("input, textarea, select, [contenteditable], button, a, [role='button'], .modal, .status-rail, header, [data-testid='dock'], [data-testid='my-arts-panel']")) return;
      if (document.querySelector(".modal-backdrop")) return;
      if (e.key === "Tab") {
        // Tab steps through the arts only while the board itself has the keyboard; at the first or last
        // art it carries on to the tools, so they stay reachable without a mouse.
        if (e.target !== a.boardRef.current) return;
        const order = a.readingOrder(), at = order.indexOf(selectedRef.current);
        if (e.shiftKey ? at === 0 : at === order.length - 1) return;
        e.preventDefault();
        a.selectByKey(e.shiftKey ? "prev" : "next");
      } else if (e.key === "Enter") {
        if (!a.targetsRef.current.has(selectedRef.current)) return;
        e.preventDefault();
        a.onSelect(selectedRef.current);
        a.zoomToArt(selectedRef.current);
      } else if (e.key === " ") {
        if (a.grabToggle()) e.preventDefault();   // Space grabs/drops the selected art (free mode)
      } else if (KEY_DIRECTIONS[e.key.toLowerCase()]) {
        e.preventDefault();
        a.selectByKey(KEY_DIRECTIONS[e.key.toLowerCase()]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [latest]);

  return { selectedRef, selectByKey, readingOrder };
}

const KEY_DIRECTIONS = {
  arrowleft: "left", a: "left", arrowright: "right", d: "right",
  arrowup: "up", w: "up", arrowdown: "down", s: "down",
};
