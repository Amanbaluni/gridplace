import { useEffect, useState } from "react";

// One IntersectionObserver for the whole board. A per-art observer meant up to 100 observers and
// 100 React updates; this shares the browser work and keeps the same 25% margin.
const callbacks = new Map();   // element -> setNear
let observer = null;

function sharedObserver() {
  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) callbacks.get(entry.target)?.(entry.isIntersecting);
    }, { rootMargin: "25%" });
  }
  return observer;
}

// True while `ref`'s element is on screen or close to it. Arts far off screen skip refreshing; they
// catch up as soon as they come back.
export function useNearScreen(ref) {
  const [near, setNear] = useState(true);

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const current = sharedObserver();
    callbacks.set(element, setNear);
    current.observe(element);
    return () => {
      current.unobserve(element);
      callbacks.delete(element);
      if (!callbacks.size) {
        current.disconnect();
        if (observer === current) observer = null;
      }
    };
  }, [ref]);

  return near;
}
