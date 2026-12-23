// Sets data-theme/data-mode/data-accent on <html> from the saved preference before first paint. Shared by
// the app (index.html, where it runs ahead of the stylesheet so a saved dark preference never
// flashes light) and the static offline page (deferred). Keep parse/resolve in sync with
// src/theme/themeStore.js (parsePref/resolveMode): validate the saved pref field by field, fall
// back to paper/auto/cobalt (legacy theme ids normalise to paper, mode/accent kept), resolve
// Auto against the device scheme. Standalone: both pages are served under CSP script-src 'self', so no
// imports and no inline script.
(function () {
  var THEMES = ["paper"];
  var MODES = ["auto", "light", "dark"];
  var ACCENTS = ["cobalt", "ember", "moss", "plum"];
  var theme = "paper";
  var modeSetting = "auto";
  var accent = "cobalt";
  try {
    var raw = window.localStorage.getItem("gridplace-theme");
    var value = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (THEMES.indexOf(value.theme) !== -1) theme = value.theme;
      if (MODES.indexOf(value.mode) !== -1) modeSetting = value.mode;
      if (ACCENTS.indexOf(value.accent) !== -1) accent = value.accent;
    }
  } catch { /* corrupt/unavailable storage: defaults above */ }
  var mode = modeSetting;
  if (mode !== "light" && mode !== "dark") {
    var dark = false;
    try { dark = window.matchMedia("(prefers-color-scheme: dark)").matches; } catch { /* assume light */ }
    mode = dark ? "dark" : "light";
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.mode = mode;
  document.documentElement.dataset.accent = accent;
  // Browser chrome color follows the resolved mode from the very first paint (the app's
  // useTheme keeps it in sync with --bg afterwards).
  try {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", mode === "dark" ? "#121215" : "#f2f1ec");
  } catch { /* meta is cosmetic */ }
})();
