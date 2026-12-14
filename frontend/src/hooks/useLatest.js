import { useLayoutEffect, useRef } from "react";

// A ref that always holds the value from the latest committed render. Listeners, timers and animation
// frames that outlive one render read it instead of the value they were created with.
export function useLatest(value) {
  const ref = useRef(value);
  useLayoutEffect(() => { ref.current = value; });
  return ref;
}
