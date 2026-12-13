import { useEffect, useLayoutEffect, useRef } from "react";
import { openLayer } from "../utils/backStack.js";

// While `active`, the Back button calls `onClose` instead of leaving the page.
export function useBackLayer(active, onClose) {
  const latest = useRef(onClose);
  useLayoutEffect(() => { latest.current = onClose; });   // the layer lives longer than one render
  useEffect(() => (active ? openLayer(() => latest.current()) : undefined), [active]);
}

// open dialogs, oldest first, so that Esc only closes the one on top
const dialogs = [];

// A dialog's way out besides its own buttons: Esc and Back.
export function useDismiss(onClose) {
  useBackLayer(true, onClose);
  const latest = useRef(onClose);
  useLayoutEffect(() => { latest.current = onClose; });
  useEffect(() => {
    const dialog = latest;
    dialogs.push(dialog);
    const onKey = (e) => e.key === "Escape" && dialogs[dialogs.length - 1] === dialog && dialog.current();
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); dialogs.splice(dialogs.indexOf(dialog), 1); };
  }, []);
}