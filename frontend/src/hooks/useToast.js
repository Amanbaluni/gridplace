import { useCallback, useEffect, useRef, useState } from "react";

const TOAST_MS = 3500;   // how long a message ("Undid: …") stays at the top

// The short message at the top of the screen. `toast` is { n, text } or null; `n` changes
// with every message so that a new one replays the entrance. `ms` is how long a message stays.
export function useToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const showToast = useCallback((text, ms = TOAST_MS) => {
    setToast((t) => ({ n: (t?.n ?? 0) + 1, text }));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), ms);
  }, []);

  const hideToast = useCallback(() => {
    clearTimeout(timer.current);
    setToast(null);
  }, []);

  return { toast, showToast, hideToast };
}
