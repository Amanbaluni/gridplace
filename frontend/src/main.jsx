import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { startSession } from "./services/persistence.js";
import { applyInitialTheme } from "./hooks/useTheme.js";
import { installErrorLog } from "./utils/errorLog.js";
import "./index.css"; // Tailwind v4 entry (preflight + @theme token mapping) — must precede skin/sheet CSS
import "./styles/tokens.css";
import "./styles/themes.css";
import "./styles/palettes.css"; // whole-app palettes (generated; Paper stays the default)
import "./styles/retri-crt.css"; // Retri CRT theme token blocks + CRT design rules
import "./styles/wplace.css"; // Wplace theme token blocks + pillowy design rules
import "./styles/board-canvas.css"; // the one hand-written sheet: board/tiles/marks (plan §7)
import "./styles/shell.css"; // shell chrome: sidebar, toolbar, inspector column, drawer, dock

// Before anything reads the saved board: wipe it if nobody came back for 30 days, otherwise renew the deadline.
startSession();

// The saved theme/mode, applied synchronously before the first render so a dark-OS visit
// never flashes light (no inline script in index.html — the CSP forbids it).
applyInitialTheme();

// Uncaught errors land in a small in-memory ring the crash screen can show and copy (L-18).
installErrorLog();

// Offline support and "install app". Only in the production build, where the files are stable.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => console.error("Service worker failed:", error));
  });
}

// iPhone Safari ignores touch-action for page pinch-zoom, so the board keeps `touch-action: none`
// where it matters; the page itself still scrolls and zooms normally.

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);