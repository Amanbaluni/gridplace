// A small square copy of an art, taken straight from its board canvas: no tiles, no network and no
// pixel reads. The source canvas is tainted by cross-origin tiles, but drawing it onto another
// canvas with drawImage is still allowed; only reading the result back is not, and nothing here
// ever does. The target is 88 px square (2x the 34 px icon on screen).
const THUMB_SIDE = 88;

// Copies the middle of `source` onto `target`, centre-cropped to cover the square. Returns false
// when there is no picture to copy (no canvas, or a 0-sized one: the art was never drawn).
export function captureThumb(source, target) {
  const w = source?.width || 0;
  const h = source?.height || 0;
  if (!target || w <= 0 || h <= 0) return false;

  if (target.width !== THUMB_SIDE || target.height !== THUMB_SIDE) {
    target.width = THUMB_SIDE;
    target.height = THUMB_SIDE;
  }
  const ctx = target.getContext("2d");
  if (!ctx) return false;
  ctx.clearRect(0, 0, THUMB_SIDE, THUMB_SIDE);

  // Cover: the largest centred box of the source with the square's proportions. A very wide or very
  // tall art crops to a band; the side is clamped to at least one pixel so the crop is never empty
  // even for a 1 px line.
  const scale = Math.max(THUMB_SIDE / w, THUMB_SIDE / h);
  const sw = Math.min(w, Math.max(1, THUMB_SIDE / scale));
  const sh = Math.min(h, Math.max(1, THUMB_SIDE / scale));
  const sx = (w - sw) / 2;
  const sy = (h - sh) / 2;

  // A big art shrinks by many pixels per output pixel, so averaging keeps its features readable; a
  // small art grows, and nearest keeps its pixel edges crisp instead of blurring them.
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, THUMB_SIDE, THUMB_SIDE);
  return true;
}
