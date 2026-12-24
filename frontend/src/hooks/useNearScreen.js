import { useEffect, useState } from "react";
import { detectDeviceClass } from "../board/model/memory.js";

// Two shared IntersectionObservers for the whole board (on screen, and a tiered margin around it). A
// per-art observer meant up to 100 observers and 100 React updates; this shares the browser work.
// `useNearScreen` turns them into one number:
//   2 = on screen, 1 = just off screen (within the margin), 0 = far away
//
// The store is a factory so tests can inject a fake IntersectionObserver; the app shares the default
// instance, because the whole point is one pair of observers for every art.

export function createNearScreen({ Observer = globalThis.IntersectionObserver, marginPct = 25 } = {}) {
  const records = new Map();   // element -> { near, onScreen, set }
  let nearObserver = null;
  let onScreenObserver = null;

  function observerFor(margin) {
    return new Observer((entries) => {
      for (const entry of entries) {
        const record = records.get(entry.target);
        if (!record) continue;
        if (margin) record.near = entry.isIntersecting; else record.onScreen = entry.isIntersecting;
        record.set(record.onScreen ? 2 : record.near ? 1 : 0);
      }
    }, { rootMargin: margin ? `${marginPct}%` : "0px" });
  }

  // Starts watching `element` and reports levels through `setLevel`. Returns a function that stops.
  function observe(element, setLevel) {
    if (!Observer || !element) return () => {};
    nearObserver ??= observerFor(true);
    onScreenObserver ??= observerFor(false);
    records.set(element, { near: false, onScreen: false, set: setLevel });
    nearObserver.observe(element);
    onScreenObserver.observe(element);
    return () => {
      nearObserver?.unobserve(element);
      onScreenObserver?.unobserve(element);
      records.delete(element);
      if (!records.size) {
        nearObserver?.disconnect();
        onScreenObserver?.disconnect();
        nearObserver = null;
        onScreenObserver = null;
      }
    };
  }

  return { observe, size: () => records.size };
}

// Upper-tier devices preload a wider ring (60%) so arts revealed by a glide are already
// painted when they arrive; base tier keeps 25%. Either way the margin stays ahead of the
// cull margin (40% of the larger window axis), so nothing visible-but-culled-in is blank.
const shared = createNearScreen({ marginPct: detectDeviceClass().tier === "upper" ? 60 : 25 });

// Where `ref`'s element is relative to the screen. Far arts skip refreshing; they catch up as soon as
// they come back.
//
// It starts at 0: at first paint nothing is drawn until the observers say where the art is, which is
// what keeps a board of 100 arts from requesting every tile at once. Their first callback arrives on
// the next frame, well before a real tile would have finished downloading.
export function useNearScreen(ref) {
  // No observer (old browser, or a test that stubs neither): treat everything as on screen.
  const [level, setLevel] = useState(typeof IntersectionObserver === "undefined" ? 2 : 0);

  useEffect(() => shared.observe(ref.current, setLevel), [ref]);

  return level;
}
