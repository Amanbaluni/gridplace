// Global theme preference: one palette + one mode for the whole board (no per-palette mode memory).
// Pure helpers (parsePref/resolveMode) are Node-testable like board/model/memory.js;
// the storage + subscription core mirrors the save-state store in services/persistence.js.
//
// Palettes are whole-app token sets: "paper" is hand-authored in themes.css; the rest are
// generated into styles/palettes.css from source hexes at maxibestof.one/colors/palettes
// (each palette's swatch below is its source hex list, first entries are bg/ink/accent).

// Owner cap: at most 4 palettes in the picker (Paper default + 3 from maxibestof.one).
// Each swatch is the palette's standardised 5-role colour set [bg, ink, accent, secondary, mid]
// in conic order — every palette defines exactly these five roles (see gen-palettes derivation).
export const PALETTES = [
  { id: "paper", label: "Paper", swatch: ["#f2f1ec", "#17181c", "#2a56c6", "#0e7c57", "#606267"] },
  { id: "attio", label: "Attio", swatch: ["#fafafb", "#1c1d1f", "#006699", "#007d53", "#717a88"] },
  { id: "handled", label: "Handled", swatch: ["#f5f5f4", "#0c0a09", "#ff4b16", "#97daff", "#737373"] },
  { id: "royal-copenhagen", label: "Royal Copenhagen", swatch: ["#f2f1f1", "#000000", "#000aa0", "#6d72c4", "#858585"] },
];
// One theme (Paper) owns the palettes: a palette is a colour-scheme dimension inside the
// theme (data-palette), exactly as the single-colour accent dimension worked before it.
export const THEMES = ["paper"];
export const MODES = ["auto", "light", "dark"];
export const DEFAULT_PREF = { theme: "paper", mode: "auto", palette: "paper" };
const THEME_STORAGE_KEY = "gridplace-theme";

// v2 single-colour accents migrate to the palette whose accent hue is closest.
const LEGACY_ACCENT_THEMES = { cobalt: "paper", ember: "handled", moss: "attio", plum: "royal-copenhagen" };

// Validates a stored preference field by field: an unknown theme falls back to the default
// theme without discarding a valid mode, and vice versa. Accepts the stored JSON text, an
// already-parsed object, or anything else (corrupt/missing -> defaults).
export function parsePref(raw) {
  let value = raw;
  if (typeof raw === "string") {
    try { value = JSON.parse(raw); } catch { value = null; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_PREF };
  // Palette resolution across pref generations:
  // - v4: `palette` field wins when valid.
  // - v3: the palette was stored in `theme` (palettes were themes then) — a non-paper
  //   theme value names the palette; the theme itself is always "paper" now.
  // - v2: `theme:"paper"` + legacy single-colour `accent` migrates to its closest palette.
  let palette = null;
  if (PALETTES.some((p) => p.id === value.palette)) palette = value.palette;
  else if (LEGACY_ACCENT_THEMES[value.accent] && (value.theme === "paper" || !THEMES.includes(value.theme))) palette = LEGACY_ACCENT_THEMES[value.accent];
  else if (PALETTES.some((p) => p.id === value.theme)) palette = value.theme;
  return {
    theme: "paper",
    mode: MODES.includes(value.mode) ? value.mode : DEFAULT_PREF.mode,
    palette: palette ?? DEFAULT_PREF.palette,
  };
}

// Fast-cycle helpers for the Alt+T / Alt+L shortcuts (pure, tested).
export function nextPalette(palette) {
  const ids = PALETTES.map((p) => p.id);
  const i = ids.indexOf(palette);
  return ids[(i + 1) % ids.length];
}

export function nextModeSetting(mode) {
  const i = MODES.indexOf(mode);
  return MODES[(i + 1) % MODES.length];
}

export function serializePref(pref) {
  const valid = parsePref(pref && typeof pref === "object" ? pref : null);
  return JSON.stringify({ v: 4, theme: valid.theme, mode: valid.mode, palette: valid.palette });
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
  if (next.theme === current.theme && next.mode === current.mode && next.palette === current.palette) return current;
  snapshot = next;
  savePref(next);
  for (const listener of [...listeners]) {
    try { listener(next); } catch (error) { console.error(error); }
  }
  return next;
}
