import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openBoardReadable, cyanByArt, refreshTiles, watchErrors } from "./helpers.js";
import { TILE_HOST } from "../src/services/tileService.js";
import { splitPng, solidPng, spotPng } from "./png.mjs";

// The production build registers its service worker. Once it controls the page, WebKit sends the
// page's image requests through it before the test's route stubs see them, so a refreshed tile would
// get the preview server's index.html instead of the stub picture. These tests are about the change
// tracker, not offline caching, so the worker stays out of the way.
test.use({ serviceWorkers: "block" });

// These scenarios deliberately wait for the background work queue to finish, which is slower under
// a high-DPR mobile profile; the default 45 s is tight for two full board passes.
test.describe.configure({ timeout: 120_000 });

// These tests answer two questions with the real board and real browser rendering:
//   1. does Compare mark every art, and only where a tile really changed?
//   2. can a tiny colour shift (the kind device colour handling might introduce) create fake marks?

const BLACK = solidPng(1000, 1000, [0, 0, 0]);
const SHIFTED = solidPng(1000, 1000, [5, 5, 5]);   // below NOISE_LEVEL (8); must not count

async function enableChanges(page) {
  await page.locator(".board").focus();
  await page.keyboard.press("c");
  await expect(page.locator('[data-testid="compare-btn"]')).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".change-layer")].filter((layer) => layer.width > 1).length,
  )).toBe(FIXTURE.arts.length);
}

// Waits for the refresh wave to finish requesting tiles, then lets the work queue compare them.
async function settle(page) {
  let last = 0, count = 0;
  const onRequest = (request) => {
    if (request.url().includes(`${TILE_HOST}/files/`)) {
      count++;
      last = Date.now();
    }
  };
  page.on("request", onRequest);
  await refreshTiles(page);
  const started = Date.now();
  while (Date.now() - started < 15_000) {
    await page.waitForTimeout(200);
    if (count > 0 && Date.now() - last > 700) break;
  }
  page.off("request", onRequest);
  await page.waitForTimeout(2_500);   // the queue works through 32 arts in small slices
  expect(count, "the refresh actually asked for tiles").toBeGreaterThan(0);
}

function noChange(rows, label) {
  const bad = rows.filter((row) => row.marked > 0);
  expect(bad, `${label}: arts marked but no change`).toEqual([]);
}

// The queue may still be working through the board when the tile requests are done, especially on
// a high-DPR mobile profile, so keep looking until every art is red or the deadline passes.
async function waitForAllMarked(page, label) {
  const deadline = Date.now() + 25_000;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await cyanByArt(page);
    const measured = rows.filter((row) => row.total > 0);
    if (measured.length > 25 && measured.every((row) => row.ratio >= 0.8)) return rows;
    await page.waitForTimeout(400);
  }
  // Very small arts can lose a couple of edge pixels to the browser's scaling, so allow a little
  // headroom while still proving that the whole art is covered.
  const bad = rows.filter((row) => row.total > 0 && row.ratio < 0.8);
  expect(bad, `${label}: arts with too little cyan`).toEqual([]);
  expect(rows.filter((row) => row.total > 0).length, `${label}: arts measured`).toBeGreaterThan(25);
  return rows;
}

async function changeScenario(page) {
  const errors = watchErrors(page);
  let tile = BLACK;
  await openBoard(page, FIXTURE, () => tile);
  await enableChanges(page);

  // 0. Toggling Compare on must not flash the whole board. Two regressions are pinned here:
  //    (a) a fresh tracker's retint used to paint its still-unsized 1x1 overlay placeholder in
  //        the changed colour — CSS stretched that one pixel over the whole art (the reported
  //        "everything flashes the changed colour on Compare-on"). Unsized overlays must stay
  //        hidden, and no overlay may carry tint before any tile has actually changed.
  //    (b) the seed frame is the baseline, so the first redraws after enabling mark nothing.
  await page.waitForTimeout(300);
  const placeholderState = await page.evaluate(() =>
    [...document.querySelectorAll(".change-layer")].map((layer) => ({
      w: layer.width,
      visibility: getComputedStyle(layer).visibility,
    })));
  const unsizedHidden = placeholderState.filter((l) => l.w <= 1).every((l) => l.visibility === "hidden");
  expect(unsizedHidden, "unsized overlay placeholders are never painted").toBe(true);
  await page.waitForTimeout(1200);
  noChange(await cyanByArt(page), "immediately after switching Compare on");

  // 1. The same pictures arrive again (the normal 60 s refresh): nothing is marked.
  await settle(page);
  noChange(await cyanByArt(page), "identical refresh");

  // 2. Every channel moves by 5/255: still below the noise floor, so still nothing is marked. This is
  // the closest browser-level stand-in for a device shifting colours while it decodes or draws.
  tile = SHIFTED;
  await settle(page);
  noChange(await cyanByArt(page), "sub-noise colour shift");

  // 3. A real edit on every tile: every art must show cyan, and only cyan.
  tile = solidPng(1000, 1000, [255, 255, 255]);
  await settle(page);
  await waitForAllMarked(page, "real edit");

  // Switching Compare off takes every overlay away again.
  await page.locator(".board").focus();
  await page.keyboard.press("c");
  await expect(page.locator(".change-layer")).toHaveCount(0);
  expect(errors).toEqual([]);
}

test("changes are reliable on every art, and sub-noise shifts are not changes", async ({ page }) => {
  await changeScenario(page);
});

test.describe("mobile profile", () => {
  // Phone-shaped viewport, high DPR, touch and isMobile: Chromium's mobile rendering path, which is
  // where scaling and colour handling differ most from a desktop window.
  test.use({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test("changes are reliable on a mobile profile too", async ({ page }) => {
    await changeScenario(page);
  });
});

// A real edit is usually partial. The left half of every tile turns white; arts that sit entirely
// in the untouched half must stay black, and the others must show roughly the changed fraction.
// The queue may still be working through the board when the tile requests are done, so wait until
// the cyan on screen has caught up with the half-tile edit before checking exact proportions.
async function waitForPartial(page, expectedFor) {
  const deadline = Date.now() + 25_000;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await cyanByArt(page);
    const pending = rows.some((row) =>
      row.full && row.total > 600 && expectedFor(row.id) >= 0.02 && row.ratio < expectedFor(row.id) * 0.85);
    if (!pending) return rows;
    await page.waitForTimeout(400);
  }
  return rows;
}

test("a partial tile edit is marked only on its changed side", async ({ page }) => {
  const errors = watchErrors(page);
  let tile = BLACK;
  await openBoard(page, FIXTURE, () => tile);
  await enableChanges(page);

  tile = splitPng(1000, 1000, [255, 255, 255], [0, 0, 0]);
  await settle(page);

  const expectedFor = (id) => leftHalfFraction(FIXTURE.arts.find((a) => a._id === id));
  const rows = await waitForPartial(page, expectedFor);
  const fullyVisible = rows.filter((row) => row.full && row.total > 600);
  expect(fullyVisible.length, "arts fully inside the window").toBeGreaterThan(15);

  for (const row of fullyVisible) {
    const expected = expectedFor(row.id);
    if (expected < 0.02) {
      expect(row.marked, `${row.id} is entirely in the unchanged half`).toBe(0);
    } else if (expected > 0.1) {
      expect(Math.abs(row.ratio - expected), `${row.id}: ${row.ratio} vs expected ${expected}`).toBeLessThan(0.08);
    }
  }
  expect(errors).toEqual([]);
});

// The circle around a wplace art is its own; this maps the fixture's tile geometry to how much of an
// art lies in the left half of the tiles it covers.
function leftHalfFraction(art) {
  const x0 = art.tx * 1000 + art.px;
  const y0 = art.ty * 1000 + art.py;
  const x1 = x0 + art.width;
  const y1 = y0 + art.height;
  let changed = 0;
  for (let tileY = Math.floor(y0 / 1000); tileY <= Math.floor((y1 - 1) / 1000); tileY++) {
    for (let tileX = Math.floor(x0 / 1000); tileX <= Math.floor((x1 - 1) / 1000); tileX++) {
      const split = tileX * 1000 + 500;
      const overlapX = Math.max(0, Math.min(x1, split) - Math.max(x0, tileX * 1000));
      const overlapY = Math.max(0, Math.min(y1, (tileY + 1) * 1000) - Math.max(y0, tileY * 1000));
      changed += overlapX * overlapY;
    }
  }
  return changed / (art.width * art.height);
}

// A 2,000,000-pixel art is drawn from two tiles. Exactly one pixel of one tile changes by 14 levels,
// about the gap between the closest wplace colours. The real overlay is read directly (the tiles are
// same-origin in this test), so this covers the whole pipeline: tile decode, 1:1 drawing, comparison
// and overlay.
test("a single changed pixel on a 2-million-pixel art is detected end to end", async ({ page }) => {
  const errors = watchErrors(page);
  const W = 2000, H = 1000;
  const BASE = [93, 163, 102];
  const SPOT = [93, 163, 116];   // +14 blue: the weakest channel through the grey mask
  const board = {
    arts: [{ _id: "single-pixel-2m", name: "two million", tx: 0, ty: 0, px: 0, py: 0, width: W, height: H }],
    layout: null,
    ratio: 2,
  };
  let edited = false;
  await openBoardReadable(page, board, (path) =>
    edited && path.endsWith("/1/0.png")
      ? spotPng(1000, 1000, BASE, 500, 500, SPOT)
      : solidPng(1000, 1000, BASE));

  await page.locator(".board").focus();
  await page.keyboard.press("c");
  await expect(page.locator(".change-layer")).toHaveCount(1);

  edited = true;
  await refreshTiles(page);
  const inspect = () => page.evaluate(() => {
    const layer = document.querySelector(".change-layer");
    const { data } = layer.getContext("2d").getImageData(0, 0, layer.width, layer.height);
    const points = [];
    for (let p = 0; p < data.length / 4; p++) {
      const i = p * 4;
      const hi = Math.max(data[i], data[i + 1], data[i + 2]);
      const lo = Math.min(data[i], data[i + 1], data[i + 2]);
      if (hi > 120 && hi - lo > 80) points.push([p % layer.width, Math.floor(p / layer.width)]);
    }
    const canvas = document.querySelector(".art-canvas");
    const pixel = (x, y) => [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
    return {
      width: layer.width,
      height: layer.height,
      count: points.length,
      points: points.slice(0, 4),
      changed: pixel(1500, 500),
      neighbour: pixel(1500, 501),
    };
  });

  // The comparison is queued in slices, so wait for the overlay to catch up instead of guessing.
  await expect.poll(async () => (await inspect()).count, { timeout: 20_000, intervals: [250, 500, 1000] }).toBe(1);
  const result = await inspect();

  expect(result.width).toBe(W);
  expect(result.height).toBe(H);
  expect(result.points[0], "the marked pixel is where the tile changed").toEqual([1500, 500]);
  expect(result.changed.slice(0, 3), "the tile pixel was drawn 1:1 onto the art").toEqual(SPOT);
  expect(result.neighbour.slice(0, 3), "the next pixel is untouched").toEqual(BASE);
  expect(errors).toEqual([]);
});
