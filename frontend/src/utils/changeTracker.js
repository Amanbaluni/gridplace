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
//   5. the kept pixels are tinted cyan (in place, so no extra full-size canvas is made) and added to
//      one overlay, which is screen-blended over the art. The overlay accumulates: a pixel stays cyan
//      until the tracker is released, which matches what the page tells the user the cyan means.
//
// A tracker holds two full-size canvases in its steady state: the previous picture and the cyan
// overlay. It briefly makes three more while it compares the one art it is working on (the new
// picture, the difference and the mask), and only one comparison runs at a time. That is why ArtTile
// only keeps one while Compare is switched on: with tracking off, a board of arts costs no memory
// here at all.

import { enqueue } from "./workQueue.js";

// Comparing every refresh needs a full-size copy of the picture, so very large arts are left out
// ("too large"). The rest share a byte budget rather than a count, because the cost is the pixel
// memory: every art keeps a previous picture and an overlay of 4 bytes per pixel.
const TRACK_MAX_PIXELS = 4_000_000;
const BYTES_PER_PIXEL = 4;
const CANVASES_PER_ART = 2;          // steady state: the previous picture + the overlay
const TRANSIENT_CANVASES = 3;        // the one art being compared: new picture + difference + mask
const DESKTOP_BUDGET_BYTES = 96 * 1024 * 1024;
const SMALL_DEVICE_SHARE = 1 / 3;

// A phone has less memory to spare, and comparing the whole board there is less useful anyway.
// `deviceMemory` is Chrome-only; on iOS, where it is missing, a coarse pointer with few cores is the
// best hint that this is a small device.
//
// `transientBytes` is the peak above the steady budget: one art is compared at a time (the work
// queue serialises the steps), so the worst case adds the canvases of the largest art a comparison
// may be made for, not one per tracked art.
export function trackingBudget() {
  const transientBytes = TRACK_MAX_PIXELS * TRANSIENT_CANVASES * BYTES_PER_PIXEL;
  if (typeof navigator === "undefined") return { budgetBytes: DESKTOP_BUDGET_BYTES, transientBytes };
  const memory = navigator.deviceMemory;
  const cores = navigator.hardwareConcurrency ?? 8;
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const small = (memory !== undefined && memory <= 4) || (memory === undefined && coarse && cores <= 4);
  return { budgetBytes: Math.round(DESKTOP_BUDGET_BYTES * (small ? SMALL_DEVICE_SHARE : 1)), transientBytes };
}

// The ids of the arts whose changes can be shown: the smallest ones first, so as many arts as
// possible are covered. The same board always gives the same answer. What was left out is reported
// per reason ("too large" is one art over the per-art cap, "overBudget" is the board running out of
// the device's tracking memory), so the UI can say what happened instead of guessing.
export function pickTracked(arts, { budgetBytes = trackingBudget().budgetBytes } = {}) {
  const ids = new Set();
  const tooLarge = [];
  const overBudget = [];
  let usedBytes = 0;
  [...arts]
    .sort((a, b) => a.width * a.height - b.width * b.height || (a._id < b._id ? -1 : 1))
    .forEach((art) => {
      const pixels = art.width * art.height;
      if (pixels > TRACK_MAX_PIXELS) { tooLarge.push(art._id); return; }
      const cost = pixels * CANVASES_PER_ART * BYTES_PER_PIXEL;
      if (usedBytes + cost > budgetBytes) { overBudget.push(art._id); return; }
      usedBytes += cost;
      ids.add(art._id);
    });
  return { ids, tooLarge, overBudget, usedBytes, budgetBytes };
}

// Runs the steps one after another, each in its own turn of the work queue: comparing a big art in
// one go would hold the page for over a tenth of a second, which is a visible stutter. `done` runs
// after the last step, so the tracker knows the comparison is over.
function inTurns(steps, done = () => {}) {
  enqueue(() => {
    const [step, ...rest] = steps;
    step();
    if (rest.length) inTurns(rest, done);
    else done();
  });
}

// The frame waiting for a comparison. Only the newest one is kept: the overlay accumulates, so every
// change that the intermediate pictures carried is either still in the latest picture or was never
// shown long enough to matter. Dropping the waiting frame before the next one is copied keeps a
// burst of refreshes at two pictures alive instead of one per repaint.
export function createPendingFrames({ release = () => {} } = {}) {
  let pending = null;
  return {
    drop() {
      if (!pending) return;
      release(pending.frame);
      pending = null;
    },
    push(frame, meta) {
      pending = { frame, ...meta };
    },
    take() {
      const slot = pending;
      pending = null;
      return slot;
    },
    get count() {
      return pending ? 1 : 0;
    },
  };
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

// A tile still missing when a picture is recorded is simply not part of the new baseline: the tracker
// keeps the picture it already had for that area, so a failed tile can never turn into "everything
// changed" on the next success. Only areas a tile really delivered are marked as seen.

const BLACK = "rgb(0, 0, 0)";
// Cyan, not red: red is a wplace palette colour and the board is already warning-yellow and green,
// so a distinct hue reads as "this app is showing you something" rather than as art.
//
// The stylesheet owns the colour (`--change` in tokens.css), and `tests/security.mjs` fails if the
// two disagree. This value is the fallback for Node, where there is no document to read it from.
export const CHANGE_TINT_FALLBACK = "rgb(46, 216, 255)";

let cachedTint = "";
function changeTint() {
  if (cachedTint) return cachedTint;
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return CHANGE_TINT_FALLBACK;
  const value = getComputedStyle(document.documentElement).getPropertyValue("--change").trim();
  cachedTint = value || CHANGE_TINT_FALLBACK;
  return cachedTint;
}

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

// Turns the white in the mask into the change tint, in place. Shown with mix-blend-mode: screen,
// black adds nothing, so no CSS filter is needed.
function tintInPlace(mask) {
  const ctx = context(mask);
  ctx.globalCompositeOperation = "multiply";
  fill(ctx, changeTint(), mask.width, mask.height);
  ctx.globalCompositeOperation = "source-over";
}

// The overlay starts out blank black. Setting its size clears it, so that is the only moment it has
// to be filled; filling again would erase the changes it already holds.
function prepareOverlay(overlay, width, height) {
  if (overlay.width === width && overlay.height === height) return;
  overlay.width = width;   // this also clears the canvas
  overlay.height = height;
  fill(context(overlay), BLACK, width, height);
}

// Adds this update's tinted pixels to the overlay without removing earlier ones. "lighten" keeps the
// larger value of each channel, so black adds nothing and a tinted pixel stays tinted.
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
  let previousFrame = null;   // the picture as it was after the last finished comparison
  let activeBefore = null;    // the baseline of the comparison that is running
  let lastToken = null;       // the draw token of that update (not the tile version: a retry that
                              // finally loaded is a new picture even when the version is the same)
  let disposed = false;
  let running = false;        // a comparison is in the work queue
  let scheduled = false;      // ...and its first step is already queued
  const seenAreas = new Set();   // tile areas that have been in a recorded picture at least once
  const pending = createPendingFrames({ release: releaseCanvas });

  function noteLoaded(loaded) {
    for (const { x, y } of loaded) seenAreas.add(`${x},${y}`);
  }

  // One comparison at a time, and only when a frame is waiting: a second comparison would interleave
  // with the steps of the first one, and a frame that arrives meanwhile simply replaces the waiting
  // one.
  function requestCompare() {
    if (disposed || running || scheduled || !pending.count) return;
    scheduled = true;
    enqueue(compare);
  }

  function startFrom(frame, loaded) {
    prepareOverlay(overlay, frame.width, frame.height);
    noteLoaded(loaded);
    requestCompare();
  }

  function compare() {
    scheduled = false;
    if (disposed) { pending.drop(); return; }
    const slot = pending.take();
    if (!slot) return;
    const { frame, loaded, missing } = slot;
    const before = previousFrame;
    previousFrame = frame;
    if (!before) { startFrom(frame, loaded); return; }
    if (before.width !== frame.width || before.height !== frame.height) {
      // The art was resized: nothing in the old picture is in the same place, so start over.
      releaseCanvas(before);
      seenAreas.clear();
      startFrom(frame, loaded);
      return;
    }

    activeBefore = before;
    running = true;
    let difference = null, mask = null, flag = null;
    inTurns([
      // Only a loaded area is new information. A tile that failed keeps the picture the tracker
      // already had for its area (put back into the new frame), so a failed tile is never compared.
      () => {
        if (disposed) return;
        const frameCtx = context(frame);
        for (const { x, y, w, h } of missing) frameCtx.drawImage(before, x, y, w, h, x, y, w, h);
      },
      // An area being seen for the first time has nothing to compare with either, but its new pixels
      // do become the baseline: it is copied into the old picture only, so the next comparison starts
      // from what the tile really delivered instead of from the blank it replaced.
      () => {
        if (disposed) return;
        const beforeCtx = context(before);
        for (const { x, y, w, h } of loaded) {
          if (seenAreas.has(`${x},${y}`)) continue;
          beforeCtx.drawImage(frame, x, y, w, h, x, y, w, h);
        }
        noteLoaded(loaded);
      },
      // The baseline has done its job once the difference exists: releasing it here keeps the peak
      // at three canvases for this art (new picture, difference, mask), not four.
      () => {
        if (disposed) return;
        difference = createDifference(before, frame);
        releaseCanvas(before);
        activeBefore = null;
      },
      () => {
        if (disposed) return;
        mask = createMask(difference);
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
    ], () => {
      // `frame` is the baseline now, and a picture that arrived during the comparison gets its turn.
      releaseCanvas(activeBefore);
      activeBefore = null;
      running = false;
      requestCompare();
    });
  }

  // `artCanvas` has just been drawn; `token` is unique per completed draw; `loaded` lists the areas
  // that came from a tile and `missing` the ones that did not. A failed tile keeps the picture the
  // tracker already had for its area, so it is neither compared nor remembered as a baseline.
  function recordFrame(artCanvas, token, loaded, missing = []) {
    if (disposed || token === lastToken || !loaded.length) return;   // already recorded, or no new pixels
    lastToken = token;
    // The canvas is reused by the next draw, so its pixels are copied here and now. A frame that was
    // still waiting is dropped first: the newer picture already contains its changes, and dropping it
    // before the copy keeps a burst of repaints from holding one picture per draw.
    pending.drop();
    pending.push(flatten(artCanvas), { loaded, missing });
    requestCompare();
  }

  // For tests and the e2e tracker spec: at most one frame waits, and at most one comparison runs.
  function stats() {
    return { pending: pending.count, running, baseline: previousFrame ? 1 : 0 };
  }

  function dispose() {
    disposed = true;
    // Queued steps check `disposed`; this frees what they may already have made.
    releaseCanvas(previousFrame, overlay, activeBefore);
    pending.drop();
    previousFrame = null;
    activeBefore = null;
    seenAreas.clear();
  }

  return { recordFrame, overlay, dispose, stats };
}
