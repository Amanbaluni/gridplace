import { useSyncExternalStore } from "react";

// How often every art asks the wplace canvas for fresh tiles. Arts are spread over a handful of
// refresh slots instead of all refreshing on the same tick: with 30+ arts, one synchronised wave
// meant dozens of image requests and a repaint spike every interval. Six slots keep most of the
// tile sharing (arts on the same tile often fall in the same slot) while smoothing the rest.
const REFRESH_MS = 60 * 1000;
const CHECK_MS = 5 * 1000;
const SLOTS = 6;

// A stable slot per art id. The offset shifts that art's 60 s boundary, so only about a sixth of the
// board refreshes at any one moment.
function slotFor(id) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return (hash >>> 0) % SLOTS;
}

const versionFor = (id, now = Date.now()) => Math.floor((now - (slotFor(id) * REFRESH_MS) / SLOTS) / REFRESH_MS);

const listeners = new Map();    // id -> Set<callback>
const versions = new Map();     // id -> the version last announced
let timer = 0;

// A hidden tab doesn't refresh; it catches up the moment it becomes visible again.
function update() {
  if (document.hidden) return;
  const now = Date.now();
  for (const id of listeners.keys()) {
    const next = versionFor(id, now);
    if (next === versions.get(id)) continue;
    versions.set(id, next);
    listeners.get(id).forEach((listener) => listener());
  }
}

function subscribe(id, listener) {
  let set = listeners.get(id);
  if (!set) {
    set = new Set();
    listeners.set(id, set);
    versions.set(id, versionFor(id));   // don't fire for a version this art was just rendered with
  }
  set.add(listener);
  if (listeners.size === 1) {
    timer = setInterval(update, CHECK_MS);
    document.addEventListener("visibilitychange", update);
  }
  return () => {
    const current = listeners.get(id);
    current?.delete(listener);
    if (!current?.size) {
      listeners.delete(id);
      versions.delete(id);
    }
    if (!listeners.size) {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    }
  };
}

// A number for one art that changes once per refresh interval, at that art's own slot.
export function useTileVersion(id) {
  return useSyncExternalStore(
    (listener) => subscribe(id, listener),
    () => versionFor(id),
    () => versionFor(id),
  );
}
