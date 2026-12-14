// Remembers which pixels of one art have changed since change tracking was switched on. The wplace
// tiles come from another site and are drawn without CORS, so their canvas is "tainted": drawing it
// is allowed, reading pixels back is not. Nothing here ever reads a pixel.
//
// Everything is done by blending canvases:
//   1. the new picture is blended onto the previous one with the "difference" mode, so identical
//      pixels come out black and changed pixels come out coloured;
//   2. that is turned into a mask: pure white where a pixel changed, pure black where it did not;
//   3. the mask is shrunk to a single pixel that is white only if ANY pixel changed;
//   4. that one pixel is stretched over the mask with "multiply", which keeps the changed pixels
//      when it is white and clears the whole mask when it is black;
//   5. the kept pixels are tinted red (in place, so no extra full-size canvas is made) and added to
//      one overlay, which is screen-blended over the art. The overlay accumulates: a pixel stays red
//      until the tracker is released, which matches what the page tells the user the red means.
//
// A tracker holds two full-size canvases (the previous picture and the red overlay) and briefly
// makes more while comparing. That is why ArtTile only keeps one while Changes is switched on:
// with tracking off, a board of arts costs no memory here at all.

import { enqueue } from "./workQueue.js";

// Comparing every refresh needs a full-size copy of the picture, so very large arts are left out.
// The total is limited in canvas pixels (4 bytes each) rather than art pixels, so the limit is the
// memory the trackers can take, not an abstract number.
const TRACK_MAX_PIXELS = 4_000_000;
const TRACK_BUDGET_CANVAS_PIXELS = 24_000_000;   // about 96 MB while Changes is on
const CANVASES_PER_ART = 2;                       // previous picture + overlay

// The ids of the arts whose changes can be shown: the smallest ones first, so as many arts as
// possible are covered. The same board always gives the same answer.
export function pickTracked(arts) {
  const picked = new Set();
  let used = 0;
  [...arts]
    .sort((a, b) => a.width * a.height - b.width * b.height || (a._id < b._id ? -1 : 1))
    .forEach((art) => {
      const pixels = art.width * art.height;
      const cost = pixels * CANVASES_PER_ART;
      if (pixels > TRACK_MAX_PIXELS || used + cost > TRACK_BUDGET_CANVAS_PIXELS) return;
      used += cost;
      picked.add(art._id);
    });
  return picked;
}

// Runs the steps one after another, each in its own turn of the work queue: comparing a big art in
// one go would hold the page for over a tenth of a second, which is a visible stutter.
function inTurns(steps) {
  enqueue(() => {
    const [step, ...rest] = steps;
    step();
    if (rest.length) inTurns(rest);
  });
}

// Stands in for "no pixel here", so a pixel that appears or disappears counts as a change even when
// the new colour is black. It is not a colour of the wplace palette.
const EMPTY_PIXEL_COLOR = "rgb(254, 1, 253)";

// A colour channel has to differ by MORE than this (out of 255) to count as a new pixel. It absorbs
// the small colour differences some phones produce, and must stay below the gap between the closest
// wplace colours (about 14).
const NOISE_LEVEL = 8;

// A blue-only difference reaches about 28 on the grey mask and a red-only one about 76; this cut
// only has to remove rounding left by the luminosity blend, so it must stay well below 28.
const MASK_NOISE_LEVEL = 8;

// A tile still missing when a picture is recorded (ArtTile retries it first), while others load, is
// taken to be blank (never painted). Anything painted there later then counts as a change.
const BLANK_AFTER = 1;

const BLACK = "rgb(0, 0, 0)";
const RED = "rgb(255, 41, 41)";

// Overlay canvases that have been filled with opaque black (an overlay starts out blank).
const preparedOverlays = new WeakSet();

function createCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  context(canvas);
  return canvas;
}

// Kept in normal memory, not on the graphics chip: phone GPUs round blend results loosely and can
// leave patterns behind, which would show up as changes that never happened.
const context = (canvas) => {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  return ctx;
};

// Canvases are not freed as soon as they are unused: browsers (Safari especially) keep their pixel
// memory until the garbage collector runs. Shrinking one to nothing hands the memory back at once.
function releaseCanvas(...canvases) {
  canvases.forEach((canvas) => {
    if (!canvas) return;
    canvas.width = 0;
    canvas.height = 0;
  });
}

function fill(ctx, color, width, height) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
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

// Makes every channel that survived the noise cut full strength and keeps zero at zero. Drawing
// white with "color-dodge" is defined as 0 for a black backdrop and 255 for white, whatever the
// backdrop's strength, so a single fill thresholds the whole canvas. Doubling a picture eight times
// to reach the same result was the most expensive part of comparing a multi-megapixel art.
function threshold(canvas) {
  const ctx = context(canvas);
  ctx.globalCompositeOperation = "color-dodge";
  fill(ctx, "rgb(255, 255, 255)", canvas.width, canvas.height);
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

// The comparison runs in two steps so neither holds the page for long. This one leaves a picture
// that is black where `before` and `after` are identical and has a full-strength channel wherever
// they differ by more than the noise level.
function createDifference(before, after) {
  const { width, height } = after;
  const difference = createCanvas(width, height);
  const ctx = context(difference);
  ctx.drawImage(before, 0, 0);
  ctx.globalCompositeOperation = "difference";
  ctx.drawImage(after, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  dropNoise(difference, NOISE_LEVEL);
  threshold(difference);   // one channel at any strength is enough to count as a change
  return difference;
}

// The three colour channels cannot be mixed by normal blending, but the "luminosity" mode can:
// on a grey background it gives a grey as bright as the difference, so any channel counts. The
// result is thresholded again and returned as pure white / black, ready to tint.
function createMask(difference) {
  const { width, height } = difference;
  const mask = createCanvas(width, height);
  const ctx = context(mask);
  fill(ctx, "rgb(128, 128, 128)", width, height);
  ctx.globalCompositeOperation = "luminosity";
  ctx.drawImage(difference, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  dropNoise(mask, MASK_NOISE_LEVEL);   // the luminosity blend rounds too; a real change is well above this
  threshold(mask);
  return mask;
}

// Halves a canvas in one direction with "lighten" (a per-pixel max). Both halves are copied 1:1 at
// whole pixels, with no scaling or smoothing, so the result is exact on every device.
function foldHalf(source, horizontal) {
  const { width, height } = source;
  const halfWidth = horizontal ? Math.ceil(width / 2) : width;
  const halfHeight = horizontal ? height : Math.ceil(height / 2);
  const folded = createCanvas(halfWidth, halfHeight);
  const ctx = context(folded);
  ctx.drawImage(source, 0, 0, halfWidth, halfHeight, 0, 0, halfWidth, halfHeight);
  const restWidth = horizontal ? width - halfWidth : width;
  const restHeight = horizontal ? height : height - halfHeight;
  if (restWidth > 0 && restHeight > 0) {
    ctx.globalCompositeOperation = "lighten";
    ctx.drawImage(source, horizontal ? halfWidth : 0, horizontal ? 0 : halfHeight, restWidth, restHeight, 0, 0, restWidth, restHeight);
    ctx.globalCompositeOperation = "source-over";
  }
  return folded;
}

// Shrinks a black / white mask to one pixel that is white if ANY pixel of it was white.
// It is halved again and again with a per-pixel max, so a lone white pixel always survives.
function createChangedFlag(mask) {
  let current = mask;
  const fold = (horizontal) => {
    const next = foldHalf(current, horizontal);
    if (current !== mask) releaseCanvas(current);
    current = next;
  };
  while (current.width > 1) fold(true);
  while (current.height > 1) fold(false);
  if (current === mask) {   // the mask was already 1 x 1: work on a copy
    current = createCanvas(1, 1);
    context(current).drawImage(mask, 0, 0);
  }
  threshold(current);   // one pixel, so this is free: any white stays white, black stays black
  return current;
}

// Reads nothing: the flag is multiplied over the mask, so a white flag keeps the mask as it is and
// a black one clears it.
function applyChangedFlag(mask, flag) {
  const ctx = context(mask);
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(flag, 0, 0, mask.width, mask.height);
  ctx.globalCompositeOperation = "source-over";
}

// Turns the white in the mask into red, in place. Shown with mix-blend-mode: screen, black adds
// nothing, so no CSS filter is needed.
function tintInPlace(mask) {
  const ctx = context(mask);
  ctx.globalCompositeOperation = "multiply";
  fill(ctx, RED, mask.width, mask.height);
  ctx.globalCompositeOperation = "source-over";
}

function prepareOverlay(overlay, width, height) {
  const resized = overlay.width !== width || overlay.height !== height;
  if (resized) {
    overlay.width = width;   // this also clears the canvas
    overlay.height = height;
  }
  if (resized || !preparedOverlays.has(overlay)) {
    fill(context(overlay), BLACK, width, height);
    preparedOverlays.add(overlay);
  }
}

// Adds this update's red pixels to the overlay without removing earlier ones. "lighten" keeps the
// larger value of each channel, so black adds nothing and red stays red.
function addToOverlay(overlay, mask) {
  prepareOverlay(overlay, mask.width, mask.height);
  const ctx = context(overlay);
  ctx.globalCompositeOperation = "lighten";
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "source-over";
}

// Keeps one art's recent changes. Call `dispose()` when the overlay is no longer wanted; it frees
// the pixel memory straight away, even on browsers that are slow to collect canvases.
export function createChangeTracker() {
  const overlay = createCanvas(1, 1);
  overlay.className = "change-layer";
  let previousFrame = null;   // the picture as it was after the last update
  let lastVersion = null;
  let disposed = false;
  const seenAreas = new Set();   // tile areas that have been in a recorded picture at least once
  const misses = new Map();      // refreshes in a row each area has had no tile

  function noteAreas(loaded, missing) {
    loaded.forEach(({ x, y }) => {
      seenAreas.add(`${x},${y}`);
      misses.delete(`${x},${y}`);
    });
    missing.forEach(({ x, y }) => {
      const key = `${x},${y}`;
      misses.set(key, (misses.get(key) ?? 0) + 1);
      if (misses.get(key) >= BLANK_AFTER) seenAreas.add(key);
    });
  }

  function forgetPicture() {
    releaseCanvas(previousFrame);
    previousFrame = null;
    seenAreas.clear();
    misses.clear();
  }

  // `artCanvas` has just been drawn for `version`; `loaded` lists the areas that came from a tile.
  function recordFrame(artCanvas, version, loaded, missing) {
    if (disposed || version === lastVersion || !loaded.length) return;   // already recorded, or nothing to record
    lastVersion = version;

    const frame = flatten(artCanvas);
    const before = previousFrame;
    previousFrame = frame;
    if (!before) {
      // Give the overlay its full size now, while the user is switching tracking on, instead of at
      // the first refresh, so a later redraw doesn't cause a memory jump.
      prepareOverlay(overlay, frame.width, frame.height);
      noteAreas(loaded, missing);
      return;
    }
    if (before.width !== frame.width || before.height !== frame.height) {
      forgetPicture();
      previousFrame = frame;
      noteAreas(loaded, missing);
      return;
    }

    // An area seen for the first time has nothing to be compared with, so it starts out as "unchanged".
    const beforeCtx = context(before);
    loaded.forEach(({ x, y, w, h }) => {
      if (seenAreas.has(`${x},${y}`)) return;
      beforeCtx.drawImage(frame, x, y, w, h, x, y, w, h);
    });
    noteAreas(loaded, missing);

    let difference = null, mask = null, flag = null;
    inTurns([
      () => { if (!disposed) difference = createDifference(before, frame); },
      () => {
        if (!disposed) mask = createMask(difference);
        releaseCanvas(difference);
        difference = null;
      },
      () => {
        if (disposed) return;
        flag = createChangedFlag(mask);
        applyChangedFlag(mask, flag);
        tintInPlace(mask);
        addToOverlay(overlay, mask);
      },
      () => releaseCanvas(mask, flag),
    ]);
  }

  function dispose() {
    disposed = true;
    // Queued steps check `disposed`; this frees what they may already have made.
    releaseCanvas(previousFrame, overlay);
    previousFrame = null;
    seenAreas.clear();
    misses.clear();
    preparedOverlays.delete(overlay);
  }

  return { recordFrame, overlay, dispose };
}
