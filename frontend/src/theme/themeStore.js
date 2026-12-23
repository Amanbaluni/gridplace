// Global theme preference: one theme + one mode for the whole board (no per-theme mode memory).
// Pure helpers (parsePref/resolveMode) are Node-testable like board/model/memory.js;
// the storage + subscription core mirrors the save-state store in services/persistence.js.

export const THEMES = ["paper"];
export const MODES = ["auto", "light", "dark"];
export const ACCENTS = ["cobalt", "ember", "moss", "plum"];
export const DEFAULT_PREF = { theme: "paper", mode: "auto", accent: "cobalt" };
const THEME_STORAGE_KEY = "gridplace-theme";

// Validates a stored preference field by field: an unknown theme falls back to the default
// theme without discarding a valid mode, and vice versa. Accepts the stored JSON text, an
// already-parsed object, or anything else (corrupt/missing -> defaults).
export function parsePref(raw) {
  let value = raw;
  if (typeof raw === "string") {
    try { value = JSON.parse(raw); } catch { value = null; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_PREF };
  return {
    theme: THEMES.includes(value.theme) ? value.theme : DEFAULT_PREF.theme,
    mode: MODES.includes(value.mode) ? value.mode : DEFAULT_PREF.mode,
    accent: ACCENTS.includes(value.accent) ? value.accent : DEFAULT_PREF.accent,
  };
}

// Fast-cycle helpers for the Alt+T / Alt+L shortcuts (pure, tested).
export function nextTheme(theme) {
  const i = THEMES.indexOf(theme);
  return THEMES[(i + 1) % THEMES.length];
}

export function nextModeSetting(mode) {
  const i = MODES.indexOf(mode);
  return MODES[(i + 1) % MODES.length];
}

export function serializePref(pref) {
  const valid = parsePref(pref && typeof pref === "object" ? pref : null);
  return JSON.stringify({ v: 2, theme: valid.theme, mode: valid.mode, accent: valid.accent });
}

// The only place "auto" means anything: resolve a setting against the device's scheme.
export function resolveMode(setting, systemDark) {
  if (setting === "light") return "light";
  if (setting === "dark") return "dark";
  return systemDark ? "dark" : "light"; // auto (and anything unknown) follows the device
}

function storage() {
  if (typeof window === "undefined") return null;   // Node suites exercise only the pure helpers
  try { return window.localStorage ?? null; } catch { return null; }
}

export function loadPref() {
  const store = storage();
  if (!store) return { ...DEFAULT_PREF };
  try { return parsePref(store.getItem(THEME_STORAGE_KEY)); }
  catch { return { ...DEFAULT_PREF }; }
}

function savePref(pref) {
  const store = storage();
  if (!store) return;
  try { store.setItem(THEME_STORAGE_KEY, serializePref(pref)); } catch { /* storage unavailable: the in-memory pref still applies */ }
}

// ---- external-store core for useSyncExternalStore ----
let snapshot = null; // null until first read, so Node tests never touch storage at import time
const listeners = new Set();

function ensureSnapshot() {
  if (snapshot === null) snapshot = loadPref();
  return snapshot;
}

export function getSnapshot() {
  return ensureSnapshot(); // stable identity: replaced only by an actual change in setPref
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setPref(partial) {
  const current = ensureSnapshot();
  const next = parsePref({ ...current, ...(partial ?? {}) });
  if (next.theme === current.theme && next.mode === current.mode && next.accent === current.accent) return current;
  snapshot = next;
  savePref(next);
  for (const listener of [...listeners]) {
    try { listener(next); } catch (error) { console.error(error); }
  }
  return next;
}
