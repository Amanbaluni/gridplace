// Sets data-theme/data-mode on <html> from the saved preference before first paint. Shared by
// the app (index.html, where it runs ahead of the stylesheet so a saved dark preference never
// flashes light) and the static offline page (deferred). Keep parse/resolve in sync with
// src/theme/themeStore.js (parsePref/resolveMode) and the palette list/bg map with PALETTES
// there: validate the saved pref field by field, fall back to paper/auto (legacy theme ids
// normalise to paper, legacy accent migrates to its closest palette), resolve Auto against
// the device scheme. Standalone: both pages are served under CSP script-src 'self', so no
// imports and no inline script.
(function () {
  var THEMES = ["paper"];
  var PALETTES = ["paper", "attio", "handled", "royal-copenhagen"];
  var MODES = ["auto", "light", "dark"];
  var LEGACY_ACCENT_THEMES = { cobalt: "paper", ember: "handled", moss: "attio", plum: "royal-copenhagen" };
  var BG_BY_PALETTE = {
    paper: ["#f2f1ec", "#121215"], attio: ["#fafafb", "#161718"], handled: ["#f5f5f4", "#090807"],
    "royal-copenhagen": ["#f2f1f1", "#000000"],
  };
  var theme = "paper";
  var palette = "paper";
  var modeSetting = "auto";
  try {
    var raw = window.localStorage.getItem("gridplace-theme");
    var value = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (PALETTES.indexOf(value.palette) !== -1) palette = value.palette;
      else if (LEGACY_ACCENT_THEMES[value.accent] && (value.theme === "paper" || THEMES.indexOf(value.theme) === -1)) palette = LEGACY_ACCENT_THEMES[value.accent];
      else if (PALETTES.indexOf(value.theme) !== -1) palette = value.theme;
      if (MODES.indexOf(value.mode) !== -1) modeSetting = value.mode;
    }
  } catch { /* corrupt/unavailable storage: defaults above */ }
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
