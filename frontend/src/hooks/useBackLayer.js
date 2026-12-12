import { useEffect, useLayoutEffect, useRef } from "react";
import { openLayer } from "../utils/backStack.js";

// While `active`, the Back button calls `onClose` instead of leaving the page.
export function useBackLayer(active, onClose) {
  const latest = useRef(onClose);
  useLayoutEffect(() => { latest.current = onClose; });   // the layer lives longer than one render
  useEffect(() => (active ? openLayer(() => latest.current()) : undefined), [active]);
}

// A dialog's way out besides its own buttons: Esc and Back.
export function useDismiss(onClose) {
  useBackLayer(true, onClose);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}