import { useCallback, useEffect, useRef } from "react";
import { openLayer } from "../utils/backStack.js";
import { WHOLE_BOARD, fitView } from "../utils/viewMath.js";
import { useLatest } from "./useLatest.js";

// The single-art view and the hints that go with it: the dimming ("focus") state, the Back-button
// layer while zoomed in, the zoom badge that fades away, and the art name sent to the status rail.
// The view work is written straight to the DOM, so zooming and panning still never re-render React.
export function useBoardChrome({
  boardRef, els, sizeRef, targetsRef, view,
  screenRect, eachHandle, hideHoverChrome, getHoverId, glideTo, artName, onNameFlash, onFocusChange,
}) {
  const focusRef = useRef({ id: null, on: false, hold: false, shownId: null });
  const backLayer = useRef(null);      // while zoomed in: removes the Back-button layer again
  const leavingRef = useRef(null);        // while Back is zooming out: { z } of the latest frame
  const badgeRef = useRef(null);
  const badgeTimer = useRef(0);
  const latest = useLatest({
    boardRef, els, sizeRef, targetsRef, view,
    screenRect, eachHandle, hideHoverChrome, getHoverId, glideTo, artName, flashName, onNameFlash, onFocusChange,
  });

  // "Single art view": zoomed in on one art so that it fills most of the window. The other arts
  // are dimmed (CSS, from the data-focus flag and the is-focus class: two cheap writes, however many
  // arts there are). Nothing else is drawn.
  function syncFocus(v = view.get()) {
    const a = latest.current;
    const f = focusRef.current, board = a.boardRef.current;
    if (!board) return;
    let on = false;
    if (f.id) {
      if (f.hold && a.view.isAnimating()) {
        on = true;    // on the way to that art
      } else {
        f.hold = false;
        const r = a.screenRect(f.id, v), { w, h } = a.sizeRef.current;
        // Dominance, not zoom level, decides focus: an art that already fills
        // the window at z=1 (full-size in either dimension) still focuses.
        on = !!r && (r.w >= w * 0.55 || r.h >= h * 0.55) && r.x + r.w / 2 > 0 && r.x + r.w / 2 < w && r.y + r.h / 2 > 0 && r.y + r.h / 2 < h;
        // Back at the whole board without dominance: forget the art, so
        // zooming by hand later can't switch this view on again.
        if (!on && v.z <= 1.001) f.id = null;
      }
    }
    if (on === f.on && (!on || f.id === f.shownId)) return;
    if (f.shownId && f.shownId !== f.id) a.els.current.get(f.shownId)?.classList.remove("is-focus");
    a.els.current.get(f.id)?.classList.toggle("is-focus", on);
    f.shownId = on ? f.id : null;
    f.on = on;
    // Focus-identity changes are rare events (not per-frame), so they may
    // cross into React state: the stats button/panel key off this.
    if (f.emittedId !== f.shownId) {
      f.emittedId = f.shownId;
      a.onFocusChange?.(f.shownId);
    }
    board.toggleAttribute("data-focus", on);
    if (on) {
      a.eachHandle((el) => el.classList.remove("on"));
      if (a.getHoverId() !== f.id) a.hideHoverChrome();   // the outline of an art that is now dimmed
    }
  }

  // Zoomed in (or focused at zoom 1 on a full-size art), the Back button (a
  // phone's or the browser's) zooms out instead of leaving the page.
  function syncBackLayer(v = view.get()) {
    const zoomed = v.z > 1.001 || focusRef.current.on;
    const out = leavingRef.current;
    if (!zoomed || (out && v.z > out.z)) leavingRef.current = null;   // arrived, or zooming in again
    else if (out) out.z = v.z;
    if (zoomed && !backLayer.current && !leavingRef.current) {
      backLayer.current = openLayer(() => {
        backLayer.current = null;   // Back has used up this layer: the next zoom needs a new one
        leavingRef.current = { z: latest.current.view.get().z };   // but not while still gliding out
        const f = focusRef.current;
        f.id = null; f.hold = false;   // exit focus even when already at z=1 (full-size art)
        latest.current.glideTo(WHOLE_BOARD);
        syncFocus(latest.current.view.get());
      });
    } else if (!zoomed && backLayer.current) { backLayer.current(); backLayer.current = null; }
  }

  // The zoom level shows for a moment whenever it changes, then fades away on its own so nothing is
  // left sitting on the board. Clicking it (while it shows) zooms back out.
  // The badge is a button only while it is on screen. When it fades it also stops being focusable,
  // so Tab never lands on an invisible control and a screen reader is not told about a hidden one.
  function paintBadge(badge, on) {
    // Hiding a focused badge would disable it under the user's hands and drop focus to <body>:
    // hand focus to the board first (the same fallback panel closes use).
    if (!on && document.activeElement === badge) {
      const board = latest.current.boardRef.current;
      if (board && document.contains(board)) board.focus({ preventScroll: true });
    }
    badge.classList.toggle("on", on);
    badge.disabled = !on;
    badge.tabIndex = on ? 0 : -1;
    badge.setAttribute("aria-hidden", on ? "false" : "true");
  }

  function syncBadge(v = view.get()) {
    const badge = badgeRef.current, board = latest.current.boardRef.current;
    if (!badge || !board) return;
    const zoomed = v.z > 1.001;
    board.toggleAttribute("data-zoomed", zoomed);
    const text = `${Math.round(v.z * 100)}%`;
    if (zoomed && (!badge.classList.contains("on") || badge.textContent !== text)) {
      badge.textContent = text;
      paintBadge(badge, true);
      clearTimeout(badgeTimer.current);
      badgeTimer.current = setTimeout(() => paintBadge(badge, false), 1600);
    }
    if (!zoomed) {
      clearTimeout(badgeTimer.current);
      badge.textContent = "";
      paintBadge(badge, false);
    }
  }

  // An art's name, shown for a moment in the status rail (keyboard moves, list picks, zooming in).
  // The rail owns the DOM and the timer; this only says which art it is.
  function flashName(id) {
    const name = latest.current.artName(id);
    if (name) latest.current.onNameFlash(name);
  }

  // ---- zooming to an art
  const zoomToArt = useCallback((id) => {
    const a = latest.current;
    const t = a.targetsRef.current.get(id);
    if (!t) return;
    const { w, h } = a.sizeRef.current;
    leavingRef.current = null;
    focusRef.current.id = id;       // dim the others from the moment the zoom starts
    focusRef.current.hold = true;
    a.glideTo(fitView(t, w, h));
    latest.current.flashName(id);
  }, [latest]);

  useEffect(() => () => {
    clearTimeout(badgeTimer.current);
    backLayer.current?.();
  }, []);

  return { focusRef, leavingRef, badgeRef, syncFocus, syncBackLayer, syncBadge, flashName, zoomToArt };
}
