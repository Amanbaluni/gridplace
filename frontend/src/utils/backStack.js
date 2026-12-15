// Makes the phone's Back button (and the browser's) close things one layer at a time (zoomed-in view,
// the arts list, a dialog) instead of leaving the page.
//
// While at least one layer is open there is exactly one extra history entry (the "guard"). Back pops
// it, the newest layer closes, and the guard is put back if more layers are still open. When the
// last layer is closed by the app itself (a button, Esc) the guard is removed again with history.back().

const GUARD = { gridplace: "back-guard" };
const layers = [];       // open layers, oldest first: { close, remove }
let waiting = false;     // a history.back() we asked for has not arrived yet; its popstate is ours, not the user's

// A reload can leave the guard of a layer that is now gone in the history. Turn that entry back into
// an ordinary one, so Back leaves the page instead of being swallowed by a layer that no longer exists.
if (history.state?.gridplace === GUARD.gridplace) history.replaceState(null, "");

// A back() can produce no popstate at all (no previous entry after a restore, or a guard the browser
// replaced). Nothing will clear `waiting` in that case, and every later Back press would be taken for
// that missing answer: the flag must not survive the page being shown again.
window.addEventListener("pageshow", () => { waiting = false; });

window.addEventListener("popstate", () => {
  if (waiting) {
    waiting = false;
    if (layers.length) history.pushState(GUARD, "");   // a layer opened while we were waiting
    return;
  }
  const layer = layers.pop();
  if (!layer) return;
  layer.close();
  if (layers.length) history.pushState(GUARD, "");
});

// Esc closes exactly the newest layer and nothing else. This runs in the capture phase, before the
// board's and dialogs' own key handlers, so a prompt or panel can never also zoom the board out.
window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const layer = layers[layers.length - 1];
  if (!layer) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  layer.close();
  layer.remove();   // behave like Back: the guard entry goes away too
}, true);

// Registers a layer; `close` runs when Back is pressed. Returns a function that removes the layer
// again, for when the app closes it by itself.
export function openLayer(close) {
  const entry = { close };
  entry.remove = () => {
    const i = layers.indexOf(entry);
    if (i < 0) return;   // Back or Esc already closed it
    layers.splice(i, 1);
    // never a second back() while one is on its way: that one would leave the page
    if (!layers.length && !waiting) { waiting = true; history.back(); }
  };
  layers.push(entry);
  if (layers.length === 1 && !waiting) history.pushState(GUARD, "");
  return entry.remove;
}