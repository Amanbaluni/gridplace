// Makes the phone's Back button (and the browser's) close things one layer at a time (zoomed-in view,
// the arts list, a dialog) instead of leaving the page.
//
// While at least one layer is open there is exactly one extra history entry (the "guard"). Back pops
// it, the newest layer closes, and the guard is put back if more layers are still open. When the
// last layer is closed by the app itself (a button, Esc) the guard is removed again with history.back().

const GUARD = { gridplace: "back-guard" };
const layers = [];       // open layers, oldest first
let waiting = false;     // a history.back() we asked for has not arrived yet; its popstate is ours, not the user's

window.addEventListener("popstate", () => {
  if (waiting) {
    waiting = false;
    if (layers.length) history.pushState(GUARD, "");   // a layer opened while we were waiting
    return;
  }
  const layer = layers.pop();
  if (!layer) return;
  layer();
  if (layers.length) history.pushState(GUARD, "");
});

// Registers a layer; `close` runs when Back is pressed. Returns a function that removes the layer
// again, for when the app closes it by itself.
export function openLayer(close) {
  layers.push(close);
  if (layers.length === 1 && !waiting) history.pushState(GUARD, "");
  return () => {
    const i = layers.indexOf(close);
    if (i < 0) return;   // Back already closed it
    layers.splice(i, 1);
    // never a second back() while one is on its way: that one would leave the page
    if (!layers.length && !waiting) { waiting = true; history.back(); }
  };
}