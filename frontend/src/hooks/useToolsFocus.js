import { useCallback, useEffect, useRef } from "react";
import { useBackLayer } from "./useBackLayer.js";

// The tools panel's closing rules and the keyboard's way back into it (extracted from BoardPage):
// the panel closes on the handle click (in BoardPage), a board press, Esc/Back, a key pressed on
// the board, or focus leaving the panel; closing ends the first-run teaching state, or a panel
// shown only by that state could never be dismissed. If the keyboard was inside the panel, it
// lands on the handle — the panel goes inert at once, so focus must never stay in it.
export function useToolsFocus({ toolsOpen, toolsShown, isPanelOpen, handleBtnRef, artsBtnRef, firstToolUse, setToolsOpen, setIsPanelOpen, themeOpen }) {
  const closeTools = useCallback(() => {
    const panel = document.querySelector(".tools-panel");
    const inside = !!panel && document.activeElement instanceof Node && panel.contains(document.activeElement);
    firstToolUse();
    setToolsOpen(false);
    if (inside) handleBtnRef.current?.focus({ preventScroll: true });
  }, [firstToolUse, handleBtnRef, setToolsOpen]);
  // the Back button of a phone or browser folds away what is open, newest first (the zoomed-in view is
  // another layer, see Board.jsx), instead of leaving the page
  useBackLayer(toolsOpen, closeTools);

  // Focus never sits under the panel (WCAG 2.2 2.4.11): tabbing or clicking out of it to the board
  // (or anywhere else) closes it first. Dialogs and the My arts drawer float above the open panel,
  // so focus moving into them does not close it — closing them returns focus to the panel's button.
  useEffect(() => {
    if (!toolsShown) return undefined;
    const onFocusIn = (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      // A mouse click blurs its panel button to <body> (see onToolsClick): that is not the
      // keyboard moving to the board, and Tab-out to <body> is handled by the Tab flag below.
      if (t === document.body || t === document.documentElement) return;
      if (t.closest(".tools-panel, .handle")) return;
      if (t.closest(".modal-backdrop, [data-testid='my-arts-panel']")) return;
      closeTools();
    };
    // Tabbing past the last control hands focus to the browser chrome (no focusin fires), so
    // remember a Tab that starts on the panel's edge control and close on the next frame if
    // focus ended up outside. A mouse click also blurs its button (see onToolsClick) and must
    // not close the panel, so focusout alone is not enough evidence — the Tab key is.
    let tabbedOut = false;
    const onKeyDown = (e) => {
      if (e.key !== "Tab") return;
      const panel = document.querySelector(".tools-panel");
      const a = document.activeElement;
      if (!panel || !(a instanceof Element) || !panel.contains(a)) return;
      const stops = [...panel.querySelectorAll("button:not(:disabled)")].filter((el) => el.getClientRects().length > 0);
      if ((!e.shiftKey && a === stops[stops.length - 1]) || (e.shiftKey && a === stops[0])) tabbedOut = true;
    };
    const onFocusOut = () => {
      if (!tabbedOut) return;
      tabbedOut = false;
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (a instanceof Element && !a.closest(".tools-panel, .handle, .modal-backdrop, [data-testid='my-arts-panel']")) closeTools();
      });
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, [toolsShown, closeTools]);

  // Closing the drawer hands the keyboard back to the Arts button that opened it, like the dialogs
  // do — when the panel is open to take it. The drawer can also be opened with L while the panel
  // is closed (its button is inert then), so otherwise the keyboard goes back to the board.
  const returnFocusToTools = useRef(false);
  const closePanel = useCallback(() => {
    setIsPanelOpen(false);
    returnFocusToTools.current = true;
  }, [setIsPanelOpen]);
  useEffect(() => {
    if (!returnFocusToTools.current) return;
    returnFocusToTools.current = false;
    const button = artsBtnRef.current;
    if (button?.isConnected && !button.closest(".tools-wrap")?.hasAttribute("inert")) {
      button.focus({ preventScroll: true });
      if (document.activeElement === button) return;
    }
    document.querySelector(".board")?.focus({ preventScroll: true });
  }, [isPanelOpen, artsBtnRef]);
  useBackLayer(isPanelOpen, closePanel);

  // Focus rule for the tools panel: opening moves focus to its first option,
  // closing returns focus to wherever it was before opening (the handle, the
  // board, P/Space invoker). Skipped when the theme popover takes over the
  // panel's place (it manages its own focus, below in ThemePopover).
  const shownRef = useRef(toolsShown);
  const openerRef = useRef(null);
  useEffect(() => {
    const was = shownRef.current;
    shownRef.current = toolsShown;
    if (toolsShown && !was) {
      const active = document.activeElement;
      openerRef.current = active instanceof HTMLElement && active !== document.body ? active : handleBtnRef.current;
      const raf = requestAnimationFrame(() => {
        document.querySelector(".tools-panel button:not(:disabled)")?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(raf);
    }
    if (!toolsShown && was && !themeOpen) {
      // Restore only when focus was inside the panel (Esc/Back/click close) or
      // was lost to <body> by inert — never yank focus back after the user
      // already tabbed/clicked out to somewhere else on purpose.
      const active = document.activeElement;
      const insidePanel = active instanceof Element && !!active.closest(".tools-panel");
      const lost = !active || active === document.body || active === document.documentElement;
      const opener = openerRef.current;
      if ((insidePanel || lost) && opener?.isConnected && !opener.closest?.("[inert]")) {
        opener.focus({ preventScroll: true });
      }
    }
    return undefined;
  }, [toolsShown, themeOpen, handleBtnRef]);

  return { closeTools, closePanel };
}
