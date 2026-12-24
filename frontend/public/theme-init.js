// Sets data-theme/data-mode on <html> from the saved preference before first paint. Shared by
// the app (index.html, where it runs ahead of the stylesheet so a saved dark preference never
// flashes light) and the static offline page (deferred). Keep parse/resolve in sync with
// src/theme/themeStore.js (parsePref/resolveMode) and the palette list/bg map with PALETTES
// there: validate the saved pref field by field, fall back to paper/auto (legacy theme ids
// normalise to paper, legacy accent migrates to its closest palette), resolve Auto against
// the device scheme. Standalone: both pages are served under CSP script-src 'self', so no
// imports and no inline script.
(function () {
  var THEMES = ["paper", "retri-crt", "wplace"];
  var PALETTES = ["paper", "attio", "handled", "royal-copenhagen", "crt-cyberpunk", "crt-matrix", "crt-synthwave", "crt-solar", "wp-winter", "wp-bubblegum", "wp-lagoon", "wp-grape"];
  var PALETTE_THEME = {
    paper: "paper", attio: "paper", handled: "paper", "royal-copenhagen": "paper",
    "crt-cyberpunk": "retri-crt", "crt-matrix": "retri-crt", "crt-synthwave": "retri-crt", "crt-solar": "retri-crt",
    "wp-winter": "wplace", "wp-bubblegum": "wplace", "wp-lagoon": "wplace", "wp-grape": "wplace",
  };
  var MODES = ["auto", "light", "dark"];
  var LEGACY_ACCENT_THEMES = { cobalt: "paper", ember: "handled", moss: "attio", plum: "royal-copenhagen" };
  var LEGACY_THEME_IDS = { mk1300: "retri-crt" };
  var LEGACY_PALETTE_IDS = {
    "mk-cyberpunk": "crt-cyberpunk", "mk-matrix": "crt-matrix",
    "mk-synthwave": "crt-synthwave", "mk-solar": "crt-solar",
  };
  var BG_BY_PALETTE = {
    paper: ["#f2f1ec", "#121215"], attio: ["#fafafb", "#161718"], handled: ["#f5f5f4", "#181616"],
    "royal-copenhagen": ["#f2f1f1", "#141414"],
    "crt-cyberpunk": ["#f9f4ff", "#151320"], "crt-matrix": ["#b8ffca", "#0f140f"],
    "crt-synthwave": ["#feeeff", "#2b0b3d"], "crt-solar": ["#fffcf0", "#2b1a10"],
    "wp-winter": ["#e8f1fe", "#232838"], "wp-bubblegum": ["#f2effa", "#2b2834"],
    "wp-lagoon": ["#e8f2f9", "#1e2e33"], "wp-grape": ["#ecf1fe", "#262a38"],
  };
  var theme = null;
  var palette = null;
  var modeSetting = "auto";
  try {
    var raw = window.localStorage.getItem("gridplace-theme");
    var value = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      var storedTheme = LEGACY_THEME_IDS[value.theme] || value.theme;
      var storedPalette = LEGACY_PALETTE_IDS[value.palette] || value.palette;
      if (THEMES.indexOf(storedTheme) !== -1) theme = storedTheme;
      if (PALETTES.indexOf(storedPalette) !== -1 && (!theme || PALETTE_THEME[storedPalette] === theme)) palette = storedPalette;
      else if (LEGACY_ACCENT_THEMES[value.accent] && (!theme || theme === "paper")) palette = LEGACY_ACCENT_THEMES[value.accent];
      else if (PALETTES.indexOf(storedTheme) !== -1) palette = storedTheme;
      if (MODES.indexOf(value.mode) !== -1) modeSetting = value.mode;
    }
  } catch { /* corrupt/unavailable storage: defaults above */ }
  if (!theme) theme = palette ? PALETTE_THEME[palette] : "paper";
  if (!palette || PALETTE_THEME[palette] !== theme) palette = theme === "retri-crt" ? "crt-cyberpunk" : theme === "wplace" ? "wp-winter" : "paper";
  var mode = modeSetting;
  if (mode !== "light" && mode !== "dark") {
    var dark = false;
    try { dark = window.matchMedia("(prefers-color-scheme: dark)").matches; } catch { /* assume light */ }
    mode = dark ? "dark" : "light";
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.palette = palette;
  document.documentElement.dataset.mode = mode;
  // Browser chrome color follows the resolved palette bg from the very first paint
  // (the app's useTheme keeps it in sync with --bg afterwards).
  try {
    var meta = document.querySelector('meta[name="theme-color"]');
    var bg = BG_BY_PALETTE[palette];
    if (meta && bg) meta.setAttribute("content", mode === "dark" ? bg[1] : bg[0]);
  } catch { /* meta is cosmetic */ }
})();
