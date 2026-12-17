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
//   5. the kept pixels are tinted with the active theme's changed colour (in place, so no extra
//      full-size canvas is made) and added to one overlay, which is screen-blended over the art. The
//      overlay accumulates: a pixel stays tinted until the tracker is released (or the theme changes,
//      which recolours it in place) — matching what the page tells the user the tint means.
//
// A tracker holds two full-size canvases in its steady state: the previous picture and the changed-
// colour overlay. It briefly makes three more while it compares the one art it is working on (the new
// picture, the difference and the mask), and only one comparison runs at a time. That is why ArtTile
// only keeps one while Compare is switched on: with tracking off, a board of arts costs no memory
// here at all.

import { enqueue } from "./workQueue.js";
import {
  ART_WORKSPACE_BYTES_PER_PIXEL, COMPARE_BYTES_PER_PIXEL, DISPLAY_BYTES_PER_PIXEL, MAX_ART_SIDE,
} from "../board/model/limits.js";
import { artPeakBytes, artPixels, fixedMemoryBytes, memoryLimitFor } from "../board/model/memory.js";
import { CHANGED_HEX, getSnapshot, resolveMode } from "../theme/themeStore.js";

// Tracking is charged to the whole-app memory model (board/model/memory.js), not a private budget:
// every art that fits the exact accounting below is tracked, however large it is; the smallest are
// kept first when not everything fits. The board itself (display canvases) is always fully live —
// tracking only decides whose changes can be tinted.
const pixelsOf = artPixels;

// The Compare share of the device limit for `arts`: what is left after the fixed reserves, every
// art's display canvas and the one comparison workspace (sized by the largest art). `transientBytes`
// is that workspace; with no arts named it assumes the largest art the board allows, so the peak is
// bounded even before a board is known. One comparison runs at a time, so it is counted once.
export function trackingBudget(arts, deviceClass) {
  const limitBytes = memoryLimitFor(deviceClass);
  const list = arts ?? [];
  const displayBytes = list.reduce((sum, art) => sum + DISPLAY_BYTES_PER_PIXEL * pixelsOf(art), 0);
  const workspaceBytes = list.length
    ? Math.max(...list.map((art) => artPeakBytes(art)))
    : ART_WORKSPACE_BYTES_PER_PIXEL * MAX_ART_SIDE * MAX_ART_SIDE;
  return {
    budgetBytes: Math.max(0, limitBytes - fixedMemoryBytes(deviceClass) - displayBytes - workspaceBytes),
    transientBytes: workspaceBytes,
    limitBytes,
  };
}

// The ids of the arts whose changes can be shown. With an explicit `budgetBytes` the choice is:
// Compare's steady canvases (COMPARE_BYTES_PER_PIXEL per pixel) against that budget, smallest first,
// no per-art cap. Without one, the memory model decides by exact accounting for every board: keep
// the smallest arts whose actual total — fixed reserves + display canvases for ALL arts + steady
// Compare canvases for the tracked ones + the workspace of the largest tracked art — still fits
// the limit. A board whose total fits tracks everything (the same answer the old within-limit
// shortcut gave); a board that does not fit tracks a subset, smallest first. Same board, same answer.
export function pickTracked(arts, { budgetBytes, deviceClass } = {}) {
  const ids = new Set();
  const tooLarge = [];   // kept in the result for shape; nothing is too large any more
  const overBudget = [];
  const sorted = [...(arts ?? [])].sort((a, b) => pixelsOf(a) - pixelsOf(b) || (a._id < b._id ? -1 : 1));
  let usedBytes = 0;     // Compare's steady canvases for the tracked arts

  if (budgetBytes != null) {
    for (const art of sorted) {
      const cost = COMPARE_BYTES_PER_PIXEL * pixelsOf(art);
      if (usedBytes + cost > budgetBytes) { overBudget.push(art._id); continue; }
      usedBytes += cost;
      ids.add(art._id);
    }
    return { ids, tooLarge, overBudget, usedBytes, budgetBytes };
  }

  const budget = memoryLimitFor(deviceClass);
  const baseBytes = fixedMemoryBytes(deviceClass)
    + DISPLAY_BYTES_PER_PIXEL * sorted.reduce((sum, art) => sum + pixelsOf(art), 0);
  let trackedPixels = 0, largestTrackedBytes = 0;
  for (const art of sorted) {
    const pixels = pixelsOf(art);
    const cost = COMPARE_BYTES_PER_PIXEL * pixels;
    const projected = baseBytes + COMPARE_BYTES_PER_PIXEL * trackedPixels + cost
      + Math.max(largestTrackedBytes, ART_WORKSPACE_BYTES_PER_PIXEL * pixels);
    if (projected > budget) { overBudget.push(art._id); continue; }
    trackedPixels += pixels;
    largestTrackedBytes = Math.max(largestTrackedBytes, ART_WORKSPACE_BYTES_PER_PIXEL * pixels);
    usedBytes += cost;
    ids.add(art._id);
  }
  return { ids, tooLarge, overBudget, usedBytes, budgetBytes: budget };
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
      if (pending) release(pending.frame);   // the overwritten frame must hand its canvas back too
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
// The changed colour comes from the theme store (`--changed` per theme/mode in themes.css, mirrored
// as CHANGED_HEX in themeStore.js and parity-checked by tests/themes.mjs), resolved fresh at every
// draw so a theme switch recolours new marks at once. It stays distinct from the wplace palette in
// every theme, so changed pixels read as "this app is showing you something" rather than as art.
//
// `tests/security.mjs` also requires the tokens.css fallback `--changed` to equal this no-DOM
// fallback: the atelier-light changed colour (#b80f66) from the tokens.css fallback block.
export const CHANGE_TINT_FALLBACK = "rgb(184, 15, 102)";
const CHANGE_TINT_FALLBACK_HEX = "#b80f66";

function systemDarkNow() {
  try { return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches; }
  catch { return false; }
}

// The canvas tint for a preference: the theme's changed hex for its resolved mode. Pure when both
// arguments are given (the Node suites call it that way); with none it reads the live store snapshot
// and the device scheme. Anything unrecognised falls back field by field (unknown theme -> atelier,
// unknown mode -> resolved from the device), and a throw anywhere -> the atelier-light fallback.
export function resolveTint(pref, systemDark) {
  try {
    const p = pref ?? getSnapshot();
    const theme = CHANGED_HEX[p?.theme] ? p.theme : "atelier";
    const mode = resolveMode(p?.mode, systemDark ?? systemDarkNow());
    return CHANGED_HEX[theme][mode] ?? CHANGE_TINT_FALLBACK_HEX;
  } catch { return CHANGE_TINT_FALLBACK; }
}

function changeTint() {
  return resolveTint();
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

// The comparison runs as a sequence of small queue steps so no single step holds the page for
// long: on a 2048px art each full-canvas blend/fill alone costs tens of milliseconds on a
// software canvas, so blending, noise-drop and threshold are separate steps the work queue can
// interleave with painting. The arithmetic per step is unchanged from doing them in one breath.
// This one leaves a picture that is black where `before` and `after` are identical and has a
// full-strength channel wherever they differ by more than the noise level (after dropNoise and
// threshold, which the caller runs as the following steps).
function blendDifference(before, after) {
  const { width, height } = after;
  const difference = createCanvas(width, height);
  const ctx = context(difference);
  ctx.drawImage(before, 0, 0);
  ctx.globalCompositeOperation = "difference";
  ctx.drawImage(after, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  return difference;
}

// The three colour channels cannot be mixed by normal blending, but the "luminosity" mode can:
// on a grey background it gives a grey as bright as the difference, so any channel counts.
// dropNoise and threshold (the caller's next steps) turn that into pure white / black, ready
// to tint.
function luminosityMask(difference) {
  const { width, height } = difference;
  const mask = createCanvas(width, height);
  const ctx = context(mask);
  fill(ctx, "rgb(128, 128, 128)", width, height);
  ctx.globalCompositeOperation = "luminosity";
  ctx.drawImage(difference, 0, 0);
  ctx.globalCompositeOperation = "source-over";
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

// Recolours an accumulated overlay after a theme switch, without ever reading its pixels (it can be
// tainted, exactly like the art): the luminosity blend over grey turns every tinted pixel into a grey
// as bright as the tint (far above the noise cut in every theme) and black stays black, the threshold
// restores pure white/black, and the new tint multiplies over it. One transient copy of the overlay
// is made and released; the steady-state canvas count is unchanged.
function retintOverlayInPlace(overlay, prepared) {
  // An overlay that was never prepared (still the 1×1 placeholder every tracker starts with) has
  // no marks to recolour: retinting it would paint its single pixel in the changed colour, and
  // CSS stretches that pixel over the whole art — the Compare-on flash. A genuine 1×1 art's
  // overlay IS prepared (by startFrom/addToOverlay), so it recolours normally.
  if (!prepared) return;
  const { width, height } = overlay;
  const copy = createCanvas(width, height);
  context(copy).drawImage(overlay, 0, 0);
  const ctx = context(overlay);
  fill(ctx, "rgb(128, 128, 128)", width, height);
  ctx.globalCompositeOperation = "luminosity";
  ctx.drawImage(copy, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  releaseCanvas(copy);
  dropNoise(overlay, MASK_NOISE_LEVEL);
  threshold(overlay);
  tintInPlace(overlay);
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
  let overlayPrepared = false;   // becomes true when startFrom/addToOverlay first sizes the overlay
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
    overlayPrepared = true;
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
      () => {
        if (disposed) return;
        difference = blendDifference(before, frame);
      },
      () => {
        if (disposed) return;
        dropNoise(difference, NOISE_LEVEL);
      },
      // The baseline has done its job once the difference exists: releasing it here keeps the peak
      // at three canvases for this art (new picture, difference, mask), not four.
      () => {
        if (disposed) return;
        threshold(difference);   // one channel at any strength is enough to count as a change
        releaseCanvas(before);
        activeBefore = null;
      },
      () => {
        if (disposed) return;
        mask = luminosityMask(difference);
      },
      () => {
        if (disposed) return;
        dropNoise(mask, MASK_NOISE_LEVEL);   // the luminosity blend rounds too; a real change is well above this
      },
      () => {
        if (disposed) return;
        threshold(mask);
        releaseCanvas(difference);
        difference = null;
      },
      () => {
        if (disposed) return;
        flag = createChangedFlag(mask);
        applyChangedFlag(mask, flag);
        tintInPlace(mask);
        overlayPrepared = true;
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

  // Recolours the accumulated overlay to the live theme tint (called when the theme changes while
  // Compare is on; the tint is resolved fresh inside, so no colour is passed in). Synchronous, so
  // it cannot interleave with a comparison step: queued steps only run between queue turns.
  function retint() {
    if (disposed) return;
    retintOverlayInPlace(overlay, overlayPrepared);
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

  return { recordFrame, overlay, dispose, stats, retint };
}
