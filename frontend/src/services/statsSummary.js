import { useCallback, useState, useSyncExternalStore } from "react";

// Persisted per-geometry stats summaries (prototype board overview source).
// Written on every successful count; read without fetching so the docked
// inspector and overview can render checked arts instantly. Keyed by tile
// geometry exactly like snappedStore so a moved/resized art misses cleanly.
const KEY = "gridplace-art-stats-summary";
const CAP = 200;
const listeners = new Set();
let cache = null;

export function geometryKey(art) {
  return art ? `${art.tx},${art.ty},${art.px},${art.py},${art.width},${art.height}` : null;
}

function readStored() {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.v === 1 && parsed.byKey && typeof parsed.byKey === "object" ? parsed.byKey : {};
  } catch { return {}; }
}

function load() {
  if (cache) return cache;
  cache = readStored();
  return cache;
}

// Another tab's writes invalidate our cached copy (and re-render subscribers).
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY) return;
    cache = null;
    listeners.forEach((fn) => fn());
  });
}

function persist() {
  try {
    const entries = Object.entries(cache);
    // Trim by recency (updatedAt), not insertion order: updating an existing key must
    // not leave it early in the order where the cap would evict it first.
    const trimmed = entries.length > CAP
      ? Object.fromEntries([...entries].sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0)).slice(0, CAP))
      : cache;
    cache = trimmed;
    localStorage.setItem(KEY, JSON.stringify({ v: 1, byKey: trimmed }));
  } catch { /* in-memory summaries still apply */ }
  listeners.forEach((fn) => fn());
}

export function summaryFor(art) {
  const key = geometryKey(art);
  return key ? load()[key] ?? null : null;
}

export function writeSummary(art, result, updatedAt = Date.now()) {
  const key = geometryKey(art);
  if (!key || !result) return;
  // Merge into a FRESH read, not the cache: another tab may have written summaries
  // since this tab loaded its copy, and writing the cached map back would erase them.
  const byKey = { ...readStored() };
  byKey[key] = {
    completed: result.completed ?? 0,
    incorrect: result.incorrect ?? 0,
    unpainted: result.unpainted ?? 0,
    targetPixels: result.targetPixels ?? 0,
    percent: result.percent ?? 0,
    perColor: (result.perColor ?? []).filter((r) => r.needed > 0).map((r) => ({ id: r.id, needed: r.needed, remaining: r.remaining })),
    bundleEtag: result.bundleEtag ?? null,
    updatedAt,
  };
  cache = byKey;
  persist();
}

export function useStatsSummaries() {
  const [, bump] = useState(0);
  const refresh = useCallback(() => bump((n) => n + 1), []);
  useSyncExternalStore(
    useCallback((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, []),
    useCallback(() => load(), []),
    useCallback(() => ({}), []),
  );
  const byKey = load();
  return { byKey, refresh, summaryForArt: (art) => summaryFor(art) };
}
