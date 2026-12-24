// Global preference: one theme + one mode + one palette for the whole board.
// Pure helpers (parsePref/resolveMode) are Node-testable like board/model/memory.js;
// the storage + subscription core mirrors the save-state store in services/persistence.js.
//
// Structure: THEME (paper | mk1300) × MODE (light/dark/auto) × PALETTE (colour scheme
// inside the theme — palettes are not themes; every theme carries its own palette set).
// Paper's palettes are generated into styles/palettes.css from maxibestof.one source
// hexes; MK1300's live in styles/mk1300.css from the MK1300v2 site's own themes.
// Each palette's swatch is its standardised 4-role set [bg, ink, accent, secondary].

// Owner cap: at most 4 palettes in the picker (Paper default + 3 from maxibestof.one).
// Each swatch is the palette's standardised 4-role colour set [bg, ink, accent, secondary]
// in conic order — every palette defines exactly these four roles (see gen-palettes derivation).
export const PALETTES = [
  { id: "paper", label: "Paper", theme: "paper", swatch: ["#f2f1ec", "#17181c", "#2a56c6", "#0e7c57"] },
  { id: "attio", label: "Attio", theme: "paper", swatch: ["#fafafb", "#1c1d1f", "#006699", "#007d53"] },
  { id: "handled", label: "Handled", theme: "paper", swatch: ["#f5f5f4", "#0c0a09", "#ff4b16", "#97daff"] },
  { id: "royal-copenhagen", label: "Royal Copenhagen", theme: "paper", swatch: ["#f2f1f1", "#000000", "#000aa0", "#6d72c4"] },
  { id: "mk-cyberpunk", label: "Cyberpunk", theme: "mk1300", swatch: ["#060412", "#e8d8ff", "#ff2d78", "#00f5ff"] },
  { id: "mk-matrix", label: "Matrix", theme: "mk1300", swatch: ["#000500", "#00ff41", "#00ff41", "#008f11"] },
  { id: "mk-synthwave", label: "Synthwave", theme: "mk1300", swatch: ["#2b0b3d", "#fbc1ff", "#ff00ff", "#00ffff"] },
  { id: "mk-solar", label: "Solar", theme: "mk1300", swatch: ["#fffcf0", "#4e342e", "#ff6f00", "#ffab40"] },
];
export const THEMES = ["paper", "mk1300"];
export const THEME_LABELS = { paper: "Paper", mk1300: "MK1300" };
export function defaultPaletteFor(theme) {
  return PALETTES.find((p) => p.theme === theme)?.id ?? "paper";
}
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
  // Theme/palette resolution across pref generations:
  // - v4: `theme` + `palette` fields win when valid and consistent (a palette from
  //   another theme falls back to that theme's default palette).
  // - v3: the palette was stored in `theme` (palettes were themes then) — a palette-id
  //   theme value names the palette, and the palette's own theme becomes the theme.
  // - v2: `theme:"paper"` + legacy single-colour `accent` migrates to its closest palette.
  const byId = (id) => PALETTES.find((p) => p.id === id);
  let theme = THEMES.includes(value.theme) ? value.theme : null;
  let palette = null;
  if (byId(value.palette) && (!theme || byId(value.palette).theme === theme)) palette = value.palette;
  else if (LEGACY_ACCENT_THEMES[value.accent] && (!theme || theme === "paper")) palette = LEGACY_ACCENT_THEMES[value.accent];
  else if (byId(value.theme)) palette = value.theme;
  if (!theme) theme = palette ? byId(palette).theme : DEFAULT_PREF.theme;
  if (!palette || byId(palette).theme !== theme) palette = defaultPaletteFor(theme);
  return {
    theme,
    mode: MODES.includes(value.mode) ? value.mode : DEFAULT_PREF.mode,
    palette,
  };
}

// Fast-cycle helpers for the Alt+T / Alt+L shortcuts (pure, tested).
export function nextPalette(palette, theme) {
  const ids = PALETTES.filter((p) => p.theme === theme).map((p) => p.id);
  if (!ids.length) return palette;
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
