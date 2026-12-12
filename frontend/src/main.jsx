import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { startSession } from "./services/boardStorage.js";

// Before anything reads the saved board: wipe it if nobody came back for a week, otherwise renew the week.
startSession();

// Offline support and "install app". Only in the production build, where the files are stable.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => console.error("Service worker failed:", error));
  });
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
