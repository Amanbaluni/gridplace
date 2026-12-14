import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { startSession } from "./services/persistence.js";
import "./styles/tokens.css";
import "./styles/board.css";
import "./styles/panels.css";
import "./styles/modals.css";

// Before anything reads the saved board: wipe it if nobody came back for 30 days, otherwise renew the deadline.
startSession();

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