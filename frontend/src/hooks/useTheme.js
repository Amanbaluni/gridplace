import { useEffect, useState, useSyncExternalStore } from "react";
import { MODES, getSnapshot, loadPref, nextModeSetting, nextTheme, resolveMode, setPref, subscribe } from "../theme/themeStore.js";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function systemDarkNow() {
  try { return typeof window !== "undefined" && !!window.matchMedia?.(DARK_QUERY).matches; }
  catch { return false; }
}

// Writes the resolved skin onto <html>: dataset.theme + dataset.mode (resolved) drive the
// themes.css blocks, dataset.modeSetting records the raw setting (auto/light/dark) for tests.
// The meta theme-color follows --bg so the browser chrome matches the board.
function applyThemeToDocument(pref, systemDark) {
  if (typeof document === "undefined") return;
  const resolved = resolveMode(pref?.mode, systemDark);
  const root = document.documentElement;
  root.dataset.theme = pref?.theme ?? "atelier";
  root.dataset.mode = resolved;
  root.dataset.modeSetting = MODES.includes(pref?.mode) ? pref.mode : "auto";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
    if (bg) meta.setAttribute("content", bg);
  }
}

// Synchronous pre-render apply (after startSession(), before createRoot in main.jsx): reads the
// saved pref and the device scheme so a dark-OS first visit never paints light.
export function applyInitialTheme() {
  const pref = loadPref();
  applyThemeToDocument(pref, systemDarkNow());
  return pref;
}

// The active theme name as a primitive string snapshot, so icon renderers can subscribe
// to theme changes alone without re-rendering on mode changes.
const getThemeSnapshot = () => getSnapshot().theme;

export function useActiveTheme() {
  return useSyncExternalStore(subscribe, getThemeSnapshot, getThemeSnapshot);
}

export function useTheme() {
  const pref = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [systemDark, setSystemDark] = useState(systemDarkNow);

  // Auto follows the device live: a scheme flip re-applies (harmless under an explicit
  // light/dark setting, where resolveMode ignores the system value).
  useEffect(() => {
    const query = window.matchMedia?.(DARK_QUERY);
    if (!query) return undefined;
    const onChange = (event) => setSystemDark(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    applyThemeToDocument(pref, systemDark);
  }, [pref, systemDark]);

  return {
    theme: pref.theme,
    modeSetting: pref.mode,
    resolvedMode: resolveMode(pref.mode, systemDark),
    setTheme: (theme) => setPref({ theme }),
    setModeSetting: (mode) => setPref({ mode }),
    cycleTheme: () => setPref({ theme: nextTheme(pref.theme) }),
    cycleMode: () => setPref({ mode: nextModeSetting(pref.mode) }),
  };
}
