import { useSyncExternalStore } from "react";

// How often every art asks the wplace canvas for fresh tiles. All arts share one clock, so a tile
// that several arts sit on is downloaded once per refresh, and every art on the board is kept live,
// on screen or not, so any art you zoom into is already current.
const REFRESH_MS = 30 * 1000;
const CHECK_MS = 5 * 1000;
const currentVersion = () => Math.floor(Date.now() / REFRESH_MS);

let version = currentVersion();
const listeners = new Set();
let timer = 0;

// A hidden tab doesn't refresh; it catches up the moment you come back.
function update() {
  if (document.hidden) return;
  const next = currentVersion();
  if (next === version) return;
  version = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    update();   // the tab may have been idle while nothing was listening
    timer = setInterval(update, CHECK_MS);
    document.addEventListener("visibilitychange", update);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    }
  };
}

// A number that changes every REFRESH_MS. It comes from the clock, so every art gets the same one.
export function useTileVersion() {
  return useSyncExternalStore(subscribe, () => version);
}
