import { useEffect, useRef } from "react";
import { openLayer } from "../utils/backStack.js";
import { useLatest } from "./useLatest.js";

// While `active`, the Back button calls `onClose` instead of leaving the page.
export function useBackLayer(active, onClose) {
  const latest = useLatest(onClose);   // the layer lives longer than one render
  useEffect(() => (active ? openLayer(() => latest.current()) : undefined), [active, latest]);
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

// open dialogs, oldest first: only the newest one answers Esc and Tab
const dialogs = [];

// Keeps Tab inside `dialog`: from the last control it wraps to the first, and the other way round.
function trapTab(event, dialog) {
  const controls = [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
  if (!controls.length) { event.preventDefault(); return; }
  const first = controls[0], last = controls[controls.length - 1], active = document.activeElement;
  if (!dialog.contains(active) || (event.shiftKey && (active === first || active === dialog)) || (!event.shiftKey && active === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

// Everything a modal dialog needs besides its own buttons: Esc and Back close it (only the newest of
// several open ones), keyboard focus moves into it and stays there, and returns to where it was when
// the dialog closes. Put the returned ref on the dialog's element, which needs tabIndex={-1}.
export function useDialog(onClose) {
  useBackLayer(true, onClose);
  const ref = useRef(null);
  const latest = useLatest(onClose);
  useEffect(() => {
    const entry = { element: ref.current, onClose: latest };
    const opener = document.activeElement;
    dialogs.push(entry);
    entry.element.focus({ preventScroll: true });
    const onKey = (e) => {
      // Esc is handled once, for every kind of layer, in utils/backStack.js.
      if (dialogs[dialogs.length - 1] !== entry || e.key !== "Tab") return;
      trapTab(e, entry.element);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      dialogs.splice(dialogs.indexOf(entry), 1);
      if (opener instanceof HTMLElement && opener !== document.body && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [latest]);
  return ref;
}
