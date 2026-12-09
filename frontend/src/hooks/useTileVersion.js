import { useSyncExternalStore } from "react";

const REFRESH_MS = 3 * 60 * 1000;
const CHECK_MS = 15 * 1000;
const currentVersion = () => Math.floor(Date.now() / REFRESH_MS);

// One clock shared by every art, however many there are: a single timer and a single listener,
// started with the first art and stopped with the last. Hidden tabs don't refresh until you come
// back.
let version = currentVersion();
const listeners = new Set();
let timer = 0;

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

// A number that changes every REFRESH_MS. It comes from the clock, so every art gets the same
// one and shared tiles are downloaded once.
export function useTileVersion() {
  return useSyncExternalStore(subscribe, () => version);
}
