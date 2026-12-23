import { useCallback, useEffect, useRef, useState } from "react";

const TOAST_MS = 5200; // prototype toast dwell; hover pauses, leaving re-arms at 2600ms
const RESUME_MS = 2600;
const STICKY_PRIORITY = ["save", "prompt", "expiry"];

// The one message surface (prototype toast, bottom-centre): a single toast at
// a time. Normal toasts are transient (`showToast`); sticky ones persist until
// their condition clears (`showSticky`/`clearSticky`, keyed, priority-ordered
// save > prompt > expiry). `toast` is the visible one: { n, text, icon,
// actionLabel, onAction, onDismiss, tone, sticky } or null. `n` changes with
// every message so re-showing the same text replays the entrance.
// `showToast(text, ms)` keeps the old positional-duration call shape;
// `showToast(text, { duration, icon, actionLabel, onAction })` is the full form.
export function useToast() {
  const [normal, setNormal] = useState(null);
  const [stickies, setStickies] = useState({});
  const timer = useRef(0);
  const nRef = useRef(0);
  const normalRef = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const armTimer = useCallback((ms) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { normalRef.current = null; setNormal(null); }, ms);
  }, []);

  const showToast = useCallback((text, optsOrMs = TOAST_MS) => {
    const opts = typeof optsOrMs === "number" ? { duration: optsOrMs } : (optsOrMs ?? {});
    const toast = {
      n: ++nRef.current,
      text,
      icon: opts.icon ?? null,
      actionLabel: opts.actionLabel ?? null,
      onAction: opts.onAction ?? null,
      onDismiss: opts.onDismiss ?? null,
      tone: opts.tone ?? null,
      sticky: false,
    };
    normalRef.current = toast;
    setNormal(toast);
    armTimer(opts.duration ?? TOAST_MS);
    return toast;
  }, [armTimer]);

  const hideToast = useCallback(() => {
    clearTimeout(timer.current);
    normalRef.current = null;
    setNormal(null);
  }, []);

  const showSticky = useCallback((id, opts) => {
    setStickies((prev) => {
      const cur = prev[id];
      if (cur && cur.text === opts.text && cur.actionLabel === (opts.actionLabel ?? null) && cur.tone === (opts.tone ?? null)) {
        return prev; // same message re-asserted (e.g. effect re-runs): keep identity, no loop
      }
      return {
        ...prev,
        [id]: {
          n: ++nRef.current,
          text: opts.text,
          icon: opts.icon ?? null,
          actionLabel: opts.actionLabel ?? null,
          onAction: opts.onAction ?? null,
          onDismiss: opts.onDismiss ?? null,
          tone: opts.tone ?? null,
          sticky: true,
          stickyId: id,
        },
      };
    });
  }, []);

  const clearSticky = useCallback((id) => {
    setStickies((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  // Hover pause (prototype): leaving re-arms a shorter fuse. Sticky toasts
  // have no timer to pause.
  const pauseToast = useCallback(() => { clearTimeout(timer.current); }, []);
  const resumeToast = useCallback(() => {
    if (normalRef.current) armTimer(RESUME_MS);
  }, [armTimer]);

  const runToastAction = useCallback((target) => {
    target?.onAction?.();
    if (target && !target.sticky) hideToast();
  }, [hideToast]);

  const stickyVisible = STICKY_PRIORITY.map((id) => stickies[id]).find(Boolean) ?? null;
  const toast = stickyVisible ?? normal;

  return { toast, showToast, hideToast, showSticky, clearSticky, pauseToast, resumeToast, runToastAction };
}
