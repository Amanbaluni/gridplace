// Sets data-theme/data-mode on <html> from the saved preference before first paint. Shared by
// the app (index.html, where it runs ahead of the stylesheet so a saved dark/retro theme never
// flashes atelier-light) and the static offline page (deferred). Keep parse/resolve in sync with
// src/theme/themeStore.js (parsePref/resolveMode): validate the saved pref field by field, fall
// back to atelier/auto, resolve Auto against the device scheme. Standalone: both pages are served
// under CSP script-src 'self', so no imports and no inline script.
(function () {
  var THEMES = ["atelier", "drafting", "pixel", "swiss", "retro"];
  var MODES = ["auto", "light", "dark"];
  var theme = "atelier";
  var modeSetting = "auto";
  try {
    var raw = window.localStorage.getItem("gridplace-theme");
    var value = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (THEMES.indexOf(value.theme) !== -1) theme = value.theme;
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
  document.documentElement.dataset.mode = mode;
})();
