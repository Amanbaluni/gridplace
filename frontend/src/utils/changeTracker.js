// Remembers which pixels of one art changed in its last few updates, without ever reading pixel data
// (the wplace tiles come from another site, so reading them back from a canvas is blocked).
//
// Everything is done by blending canvases:
//   1. the new picture is blended onto the previous one with the "difference" mode, so identical
//      pixels come out black and changed pixels come out coloured;
//   2. that is turned into a mask: pure white where a pixel changed, pure black where it did not;
//   3. the mask is shrunk to a single pixel that is white only if ANY pixel changed;
//   4. that pixel decides, for every overlay, whether it keeps its picture (nothing changed) or
//      takes the next newer one (something changed). So the indicators stay exactly as they were
//      until a real update arrives.
// The changed pixels are tinted red (see tint), and the overlays are screen-blended over the art.

export const REMEMBERED_UPDATES = 3;

// Stands in for "no pixel here", so a pixel that appears or disappears counts as a change even when
// the new colour is black. It is not a colour of the wplace palette.
const EMPTY_PIXEL_COLOR = "rgb(254, 1, 253)";

// Differences this small (out of 255) are rounding noise from the browser's drawing, not a new pixel.
const NOISE_LEVEL = 4;

const BLACK = "rgb(0, 0, 0)";
const WHITE = "rgb(255, 255, 255)";

// Overlay canvases that have been filled with opaque black (an overlay starts out blank).
const preparedOverlays = new WeakSet();

function createCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  context(canvas);
  return canvas;
}

// Kept in normal memory, not on the graphics chip: phone GPUs round blend results loosely and can leave
// patterns behind, which would show up as changes that never happened.
const context = (canvas) => canvas.getContext("2d", { willReadFrequently: true });

// Canvases are not freed as soon as they are unused: browsers (Safari especially) keep their pixel
// memory until the garbage collector runs. Shrinking one to nothing hands the memory back at once.
function release(...canvases) {
  canvases.forEach((canvas) => { if (canvas) { canvas.width = 0; canvas.height = 0; } });
}

function setSize(canvas, width, height) {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;   // this also clears the canvas
    canvas.height = height;
  }
}

function fill(ctx, color, width, height) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
}

// Adds the picture to itself `doublings` times, so every value is multiplied by 2^doublings and
// stops at the maximum. Any value above zero ends up at full strength; zero stays zero.
function amplify(canvas, doublings) {
  const ctx = context(canvas);
  const copy = createCanvas(canvas.width, canvas.height);   // never draw a canvas onto itself
  const copyCtx = context(copy);
  copyCtx.globalCompositeOperation = "copy";
  for (let i = 0; i < doublings; i++) {
    copyCtx.drawImage(canvas, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(copy, 0, 0);
  }
  ctx.globalCompositeOperation = "source-over";
  release(copy);
}

// Takes `level` off every channel, stopping at zero: max(value, level) - level.
function dropNoise(canvas, level) {
  const ctx = context(canvas);
  const color = `rgb(${level}, ${level}, ${level})`;
  ctx.globalCompositeOperation = "lighten";
  fill(ctx, color, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "difference";
  fill(ctx, color, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";
}

// A copy of the picture on an opaque background, so transparent pixels can be compared too.
function flatten(source) {
  const flat = createCanvas(source.width, source.height);
  const ctx = context(flat);
  fill(ctx, EMPTY_PIXEL_COLOR, flat.width, flat.height);
  ctx.drawImage(source, 0, 0);
  return flat;
}

// The mask with its white turned into the highlight colour (black stays black). Shown with
// mix-blend-mode: screen, black adds nothing, so no CSS filter is needed.
function tint(mask) {
  const out = createCanvas(mask.width, mask.height);
  const ctx = context(out);
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  fill(ctx, "rgb(255, 41, 41)", out.width, out.height);
  ctx.globalCompositeOperation = "source-over";
  return out;
}

// Black where `before` and `after` are identical, pure white where any colour channel differs.
function createChangeMask(before, after) {
  const { width, height } = after;

  const difference = createCanvas(width, height);
  const differenceCtx = context(difference);
  differenceCtx.drawImage(before, 0, 0);
  differenceCtx.globalCompositeOperation = "difference";
  differenceCtx.drawImage(after, 0, 0);
  differenceCtx.globalCompositeOperation = "source-over";
  dropNoise(difference, NOISE_LEVEL);
  amplify(difference, 8);   // whatever is left becomes full strength

  // The three colour channels cannot be mixed by normal blending, but the "luminosity" mode can:
  // on a grey background it gives a grey as bright as the difference, so any channel counts.
  const mask = createCanvas(width, height);
  const maskCtx = context(mask);
  fill(maskCtx, "rgb(128, 128, 128)", width, height);
  maskCtx.globalCompositeOperation = "luminosity";
  maskCtx.drawImage(difference, 0, 0);
  maskCtx.globalCompositeOperation = "source-over";
  dropNoise(mask, NOISE_LEVEL * 2);   // the luminosity blend rounds too; a real change is 28 or more here
  amplify(mask, 4);
  release(difference);
  return mask;
}

// Shrinks a black / white mask to one pixel that is white if ANY pixel of it was white.
// It is stretched to a power-of-two square and then halved again and again, which averages exactly
// four pixels into one each time; amplifying after each step keeps a lone white pixel white.
function createChangedFlag(mask) {
  let size = 1;
  while (size < Math.max(mask.width, mask.height)) size *= 2;

  let current = createCanvas(size, size);
  let ctx = context(current);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(mask, 0, 0, size, size);
  amplify(current, 4);

  while (current.width > 1) {
    const half = createCanvas(current.width / 2, current.height / 2);
    ctx = context(half);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(current, 0, 0, half.width, half.height);
    amplify(half, 4);
    release(current);
    current = half;
  }
  return current;
}

// A canvas of the given size that is entirely white or entirely black, copied from the flag.
function spreadFlag(flag, width, height, invert) {
  const spread = createCanvas(width, height);
  const ctx = context(spread);
  ctx.imageSmoothingEnabled = false;   // one pixel stretched without blurring: the same value everywhere
  ctx.drawImage(flag, 0, 0, width, height);
  if (invert) {
    ctx.globalCompositeOperation = "difference";
    fill(ctx, WHITE, width, height);   // |255 - value|
    ctx.globalCompositeOperation = "source-over";
  }
  return spread;
}

function prepareOverlay(overlay, width, height) {
  const resized = overlay.width !== width || overlay.height !== height;
  setSize(overlay, width, height);
  if (resized || !preparedOverlays.has(overlay)) {
    fill(context(overlay), BLACK, width, height);
    preparedOverlays.add(overlay);
  }
}

// overlay = overlay x notChanged + replacement x changed, where both spread flags are fully white or black.
function replaceIfChanged(overlay, replacement, changed, notChanged, scratch) {
  const scratchCtx = context(scratch);
  scratchCtx.globalCompositeOperation = "source-over";
  scratchCtx.drawImage(replacement, 0, 0);
  scratchCtx.globalCompositeOperation = "multiply";
  scratchCtx.drawImage(changed, 0, 0);          // the replacement if something changed, otherwise black

  const ctx = context(overlay);
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(notChanged, 0, 0);              // what it shows now if nothing changed, otherwise black
  ctx.globalCompositeOperation = "lighter";
  ctx.drawImage(scratch, 0, 0);                 // add whichever one is left
  ctx.globalCompositeOperation = "source-over";
}

// The overlay canvases belong to the tracker (newest first) and only enter the page while the
// changes are shown, so arts without that switched on carry no extra canvases in the document.
export function createChangeTracker() {
  const overlays = Array.from({ length: REMEMBERED_UPDATES }, (_, age) => {
    const canvas = createCanvas(1, 1);
    canvas.className = `change-layer age-${age}`;
    return canvas;
  });
  let lastVersion = null;
  let previousFrame = null;   // the picture as it was after the last update

  // `artCanvas` has just been drawn for `version`.
  function recordFrame(artCanvas, version) {
    if (version === lastVersion) return;   // already recorded this update
    lastVersion = version;

    const frame = flatten(artCanvas);
    const before = previousFrame;
    previousFrame = frame;
    if (!before) return;
    if (before.width !== frame.width || before.height !== frame.height) {
      release(before);
      return;
    }

    const { width, height } = frame;
    const mask = createChangeMask(before, frame);
    const flag = createChangedFlag(mask);
    const changed = spreadFlag(flag, width, height, false);
    const notChanged = spreadFlag(flag, width, height, true);

    overlays.forEach((overlay) => prepareOverlay(overlay, width, height));
    const scratch = createCanvas(width, height);

    // Oldest first, so each overlay takes the picture of the next newer one before that one changes.
    for (let i = overlays.length - 1; i > 0; i--) {
      replaceIfChanged(overlays[i], overlays[i - 1], changed, notChanged, scratch);
    }
       
    const tinted = tint(mask);
    replaceIfChanged(overlays[0], tinted, changed, notChanged, scratch);
    release(before, mask, tinted, flag, changed, notChanged, scratch);
    
  }

  return { recordFrame, overlays };
}