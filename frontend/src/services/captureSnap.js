// Capture flow shared by import-time snapping and the Stats panel's lazy
// capture: decode a .wplace template image, snap it to palette indices, and
// store the raw-indices record in IndexedDB (snappedStore.js). The source
// image itself is never persisted — only the snapped target survives.

import { decodeTemplateImage, snapTemplate, DEFAULT_SNAP_ALGORITHM } from "./templateSnap.js";
import { putSnapped } from "./snappedStore.js";



// Decodes, snaps and stores one art's template. Throws on decode/snap failure
// (callers decide how fatal that is — import never depends on it).
export async function captureSnappedTemplate(art, snapSource, { signal, onProgress, algorithm = DEFAULT_SNAP_ALGORITHM } = {}) {
  let dataUrl = snapSource?.dataUrl;
  if (!dataUrl && snapSource?.file) {
    const parsed = JSON.parse(await snapSource.file.text());
    dataUrl = parsed?.image?.dataUrl;
  }
  if (typeof dataUrl !== "string") throw new Error("No template image to snap.");
  const sourceImage = await decodeTemplateImage(dataUrl);
  try {
    const snapped = await snapTemplate({
      sourceImage,
      canvasWidth: art.width,
      canvasHeight: art.height,
      settings: snapSource.settings ?? {},
      algorithm,
      signal,
      onProgress,
    });
    return await putSnapped(art, snapped);
  } finally {
    sourceImage.close?.();
  }
}

// Sequential post-commit queue: snapping a 2048px photo is the expensive part
// of import, so arts are processed one at a time in the background and the
// upload modal never waits on it. One queue per tab session.
let queue = Promise.resolve();
export function enqueueSnap(art, snapSource) {
  if (!art || !snapSource) return Promise.resolve(null);
  const job = queue.then(() => captureSnappedTemplate(art, snapSource));
  queue = job.catch((err) => {
    console.error("Template snap failed (Stats will re-prompt for this art):", err);
  });
  return job;
}
