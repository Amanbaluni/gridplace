// A tiny in-memory record of the last few uncaught errors, for the crash screen to show and copy.
// Local only by design: nothing is persisted, sent anywhere, or kept across a reload — for a
// no-backend app the useful audience for a crash report is the person holding it, in the moment.

const MAX_ERRORS = 5;
const ring = [];
let installed = false;

function describe(error) {
  if (!error) return "Unknown error";
  const message = error.message ?? String(error);
  const stack = typeof error.stack === "string" ? error.stack : "";
  return stack && stack !== message ? `${message}\n${stack}` : message;
}

export function recordError(error, source = "error") {
  try {
    ring.push({ message: describe(error), source, at: Date.now() });
    if (ring.length > MAX_ERRORS) ring.shift();
  } catch { /* recording must never throw into the page it is diagnosing */ }
}

export function lastError() {
  return ring.length ? ring[ring.length - 1] : null;
}

export function errorLog() {
  return ring.map((entry) => `${new Date(entry.at).toISOString()} [${entry.source}] ${entry.message}`).join("\n\n");
}

export function installErrorLog(target = globalThis.window) {
  if (installed || !target?.addEventListener) return;
  installed = true;
  target.addEventListener("error", (event) => recordError(event.error ?? event.message, "error"));
  target.addEventListener("unhandledrejection", (event) => recordError(event.reason, "unhandledrejection"));
}
