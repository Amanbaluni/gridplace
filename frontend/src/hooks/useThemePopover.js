import { useCallback, useEffect, useRef, useState } from "react";
import { useBackLayer } from "./useBackLayer.js";
import { useLatest } from "./useLatest.js";

const THEME_HOLD_MS = 550;   // holding the handle this long opens the theme popover (the fill sweeps as it goes)
const THEME_HINT_KEY = "gridplace-theme-hint";   // prefixed, so wipeSaved() clears it with everything else
function readThemeHintSeen() {
  try { return window.localStorage.getItem(THEME_HINT_KEY) === "1"; } catch { return false; }
}

// The theme popover on the handle: hold (550ms), middle-click, or Space-hold
// (beginHold/endHold, the keyboard emulation of the pointer hold); the same gesture
// again, Esc, Back, or an outside press closes it. Opening it replaces the tools panel. The
// teaching hint is consumed by actually picking a theme, not by opening (a peek must not hide
// the only teaching for the gesture). Extracted from BoardPage; the click that toggles the tray
// stays there and asks consumeClick() whether a firing gesture already claimed it.
export function useThemePopover({ handleBtnRef, setToolsOpen, setTheme }) {
  const [themeOpen, setThemeOpen] = useState(false);     // the handle long-press/middle-click popover
  const [themeHintSeen, setThemeHintSeen] = useState(readThemeHintSeen);
  const [themeAutoFocus, setThemeAutoFocus] = useState(false);   // opening via keyboard lands on the mode toggle
  const themeOpenRef = useLatest(themeOpen);
  const holdTimer = useRef(0);
  const holdStart = useRef(null);   // { x, y } of the press that may become a long-press
  const consumedClick = useRef(false);   // the click after a firing gesture must not toggle the tray

  useEffect(() => () => clearTimeout(holdTimer.current), []);

  const markThemeHintSeen = useCallback(() => {
    setThemeHintSeen(true);
    try { window.localStorage.setItem(THEME_HINT_KEY, "1"); } catch { /* storage unavailable: teaching again next visit is harmless */ }
  }, []);

  const setThemePopoverOpen = useCallback((next, { focusModeToggle = false, returnFocus = false } = {}) => {
    themeOpenRef.current = next;
    setThemeOpen(next);
    setThemeAutoFocus(focusModeToggle && next);
    if (next) {
      setToolsOpen(false);
    } else if (returnFocus) {
      handleBtnRef.current?.focus({ preventScroll: true });
    }
  }, [themeOpenRef, handleBtnRef, setToolsOpen]);

  const toggleThemePopover = useCallback((options = {}) => {
    setThemePopoverOpen(!themeOpenRef.current, options);
  }, [setThemePopoverOpen, themeOpenRef]);

  const closeThemePopover = useCallback(() => {
    setThemePopoverOpen(false, { returnFocus: true });
  }, [setThemePopoverOpen]);
  useBackLayer(themeOpen, closeThemePopover);

  // An unrelated press closes it; presses on the popover or the handle itself do not (the
  // handle's own gestures toggle it, and swallow the click that follows).
  useEffect(() => {
    if (!themeOpen) return undefined;
    const onPointerDown = (e) => {
      if (e.target.closest?.(".theme-popover, .handle")) return;
      setThemePopoverOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [themeOpen, setThemePopoverOpen]);

  const cancelHold = useCallback(() => {
    clearTimeout(holdTimer.current);
    holdStart.current = null;
    const handle = handleBtnRef.current;
    if (handle) {
      handle.classList.remove("is-holding");
      handle.style.setProperty("--hold", "0");
    }
  }, [handleBtnRef]);

  // Shared hold gesture (pointer hold on the handle, or Space-hold from the
  // keyboard): sweeps the handle fill over THEME_HOLD_MS, then toggles the
  // popover and claims the following click/keyup so it can't also toggle the tray.
  const beginHold = useCallback((origin) => {
    cancelHold();
    consumedClick.current = false;
    holdStart.current = origin ?? { x: 0, y: 0 };
    const handle = handleBtnRef.current;
    if (handle) {
      handle.style.setProperty("--hold", "0");
      void handle.offsetWidth;   // settle the reset so the sweep transition runs from zero
      handle.classList.add("is-holding");
      handle.style.setProperty("--hold", "1");
    }
    holdTimer.current = setTimeout(() => {
      holdStart.current = null;
      consumedClick.current = true;   // the release's click belongs to this gesture, not the tray
      cancelHold();
      toggleThemePopover();
    }, THEME_HOLD_MS);
  }, [cancelHold, toggleThemePopover, handleBtnRef]);

  const onHandlePointerDown = (e) => {
    if (e.button === 1) { e.preventDefault(); return; }   // middle button: kill autoscroll; auxclick toggles
    if (e.button !== 0) return;
    beginHold({ x: e.clientX, y: e.clientY });
  };

  const onHandlePointerMove = (e) => {
    const start = holdStart.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancelHold();
  };

  const onHandleAuxClick = (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    consumedClick.current = true;
    toggleThemePopover();
  };

  const consumeClick = () => {
    if (!consumedClick.current) return false;
    consumedClick.current = false;
    return true;
  };

  const pickTheme = (id) => { setTheme(id); markThemeHintSeen(); };

  return {
    themeOpen, themeHintSeen, themeAutoFocus,
    toggleThemePopover, closeThemePopover, pickTheme, consumeClick,
    onHandlePointerDown, onHandlePointerMove, onHandleAuxClick, cancelHold,
    beginHold, endHold: cancelHold,
  };
}
