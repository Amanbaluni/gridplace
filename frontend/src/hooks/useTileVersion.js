import { useCallback, useSyncExternalStore } from "react";
import { CHECK_MS, versionFor } from "../services/tileRefresh.js";

// The schedule itself (slots, versions, the 60 s interval) lives in services/tileRefresh.js; this file
// is only the React subscription around it.
//
// The store is a factory so tests can drive it with a fake clock and fake timers; the app shares the
// default instance below, because every art has to see the same version numbers.

export function createVersionStore({
  now = () => Date.now(),
  every = CHECK_MS,
  start = (fn, ms) => setInterval(fn, ms),
  stop = (timer) => clearInterval(timer),
  isHidden = () => document.hidden,
  watchVisibility = (fn) => {
    document.addEventListener("visibilitychange", fn);
    return () => document.removeEventListener("visibilitychange", fn);
  },
} = {}) {
  const listeners = new Map();    // id -> Set<callback>
  const versions = new Map();     // id -> the version last announced
  let timer = 0;
  let unwatch = null;

  // A hidden tab doesn't refresh; it catches up the moment it becomes visible again.
  function update() {
    if (isHidden()) return;
    const at = now();
    for (const id of listeners.keys()) {
      const next = versionFor(id, at);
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
      versions.set(id, versionFor(id, now()));   // don't fire for a version this art was just rendered with
    }
    set.add(listener);
    if (listeners.size === 1) {
      timer = start(update, every);
      unwatch = watchVisibility(update);
    }
    return () => {
      const current = listeners.get(id);
      current?.delete(listener);
      if (!current?.size) {
        listeners.delete(id);
        versions.delete(id);
      }
      if (!listeners.size) {
        stop(timer);
        timer = 0;
        unwatch?.();
        unwatch = null;
      }
    };
  }

  return { subscribe, update, size: () => listeners.size };
}

const shared = createVersionStore();

// A number for one art that changes once per refresh interval, at that art's own slot.
export function useTileVersion(id) {
  // A steady subscription: an inline one is torn down and rebuilt on every render, and the shared
  // store stops its interval when the last subscriber leaves, resetting every art's slot.
  const subscribe = useCallback((listener) => shared.subscribe(id, listener), [id]);
  return useSyncExternalStore(
    subscribe,
    () => versionFor(id),
    () => versionFor(id),
  );
}
