// A registry of the art canvases the board has painted, so the My arts drawer can copy a small
// square out of one instead of loading tiles again. Copying from a canvas onto another canvas is
// allowed even when the source is tainted by cross-origin tiles, as long as no pixel is ever read.
//
// `ready` turns true only after a complete draw: until then the canvas is blank (or half painted),
// and a thumbnail taken from it would be an empty square rather than the placeholder.

const sources = new Map();   // art id -> { canvas, ready }

// Registers (or replaces) the canvas for an art. Returns the cleanup for the mounting component.
export function registerThumbSource(id, canvas) {
  if (!id || !canvas) return () => {};
  sources.set(id, { canvas, ready: false });
  return () => {
    const entry = sources.get(id);
    if (entry?.canvas === canvas) sources.delete(id);
  };
}

// The draw for this canvas finished with every tile in place.
export function markThumbSourceReady(id, canvas) {
  const entry = sources.get(id);
  if (entry?.canvas === canvas) entry.ready = true;
}

// The canvas is about to be resized (which clears it) or cleared: until the next complete draw there
// is nothing safe to copy, so the drawer keeps its placeholder instead of snapshotting a blank.
export function markThumbSourceStale(id, canvas) {
  const entry = sources.get(id);
  if (entry?.canvas === canvas) entry.ready = false;
}

// The entry for an art, or null when its tile is not mounted. Callers check `ready` before an
// automatic snapshot and only check the canvas size when the user asks for a fresh one.
export function getThumbSource(id) {
  return sources.get(id) || null;
}
