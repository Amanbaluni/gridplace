import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { FIXTURE, openBoard, openBoardReadable, openSeededBoard, markedByArt, refreshTiles, watchErrors } from "./helpers.js";
import { TILE_HOST } from "../src/services/tileService.js";
import { splitPng, solidPng, spotPng, tileBundlePng } from "./png.mjs";
import { PALETTE_VERSION } from "../src/board/model/wplacePalette.js";
import { reconcile } from "../src/board/model/layout/reconcile.js";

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
// a high-DPR mobile profile, so keep looking until every art is marked or the deadline passes.
async function waitForAllMarked(page, label) {
  const deadline = Date.now() + 25_000;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await markedByArt(page);
    const measured = rows.filter((row) => row.total > 0);
    if (measured.length > 25 && measured.every((row) => row.ratio >= 0.8)) return rows;
    await page.waitForTimeout(400);
  }
  // Very small arts can lose a couple of edge pixels to the browser's scaling, so allow a little
  // headroom while still proving that the whole art is covered.
  const bad = rows.filter((row) => row.total > 0 && row.ratio < 0.8);
  expect(bad, `${label}: arts with too few marks`).toEqual([]);
  expect(rows.filter((row) => row.total > 0).length, `${label}: arts measured`).toBeGreaterThan(25);
  return rows;
}

async function changeScenario(page) {
  const errors = watchErrors(page);
  let tile = BLACK;
  await openBoard(page, FIXTURE, () => tile);
  await enableChanges(page);

  // 0. Toggling Compare on must not flash the whole board. The old "everything flashes the
  //    changed colour on Compare-on" bug came from a retint painting a fresh tracker's unsized
  //    1x1 placeholder; that path no longer exists (marks are a colourless mask, and a
  //    transparent placeholder is a difference-blend no-op). What remains pinned here: the
  //    seed frame is the baseline, so the first redraws after enabling mark nothing.
  await page.waitForTimeout(1500);
  noChange(await markedByArt(page), "immediately after switching Compare on");

  // 1. The same pictures arrive again (the normal 60 s refresh): nothing is marked.
  await settle(page);
  noChange(await markedByArt(page), "identical refresh");

  // 2. Every channel moves by 5/255: still below the noise floor, so still nothing is marked. This is
  // the closest browser-level stand-in for a device shifting colours while it decodes or draws.
  tile = SHIFTED;
  await settle(page);
  noChange(await markedByArt(page), "sub-noise colour shift");

  // 3. A real edit on every tile: every art must be marked, and only where the tile changed.
  tile = solidPng(1000, 1000, [255, 255, 255]);
  await settle(page);
  await waitForAllMarked(page, "real edit");

  // Switching Compare off hides every overlay again (trackers keep running;
  // the layers stay mounted for tracked arts, visibility is display-only).
  await page.locator(".board").focus();
  await page.keyboard.press("c");
  await expect(page.locator('[data-testid="compare-btn"]')).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".change-layer")).toHaveCount(FIXTURE.arts.length);
  await expect(page.locator(".change-layer").first()).toBeHidden();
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
// the marks on screen have caught up with the half-tile edit before checking exact proportions.
async function waitForPartial(page, expectedFor) {
  const deadline = Date.now() + 25_000;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await markedByArt(page);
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
      // Marked pixels are stored white on black (the difference blend inverts them over the art).
      if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) points.push([p % layer.width, Math.floor(p / layer.width)]);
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

// Pixel baselines persist across sessions: a stats compute stores a palette-index snapshot
// (services/baselines.js), the tracker seeds from it on reopen, and Compare toggling never
// reseeds. So marks show changes since the last compute before the site closed, survive
// Compare off/on, and survive a reload — not merely since Compare was pressed.
test("marks persist across Compare toggle and across reopen (baseline since last close)", async ({ page }) => {
  const errors = watchErrors(page);
  const RATIO = 16 / 9;
  const WHITE = solidPng(1000, 1000, [255, 255, 255]);
  const arts = [{ _id: "base-0", name: "Baseline art", tx: 700, ty: 700, px: 10, py: 10, width: 300, height: 200 }];
  const boardData = { type: "gridplace-board", version: 1, exportedAt: "2026-12-24T00:00:00.000Z", arts, layout: reconcile(null, arts, RATIO), ratio: RATIO };

  let currentTile = BLACK;
  const spansFor = (ox, oy, w, h) => {
    const out = [];
    for (let ty = Math.floor(oy / 1000); ty <= Math.floor((oy + h - 1) / 1000); ty++)
      for (let tx = Math.floor(ox / 1000); tx <= Math.floor((ox + w - 1) / 1000); tx++) out.push({ tx, ty, png: currentTile });
    return out;
  };
  await page.route("https://stats.fixture/**", async (route) => {
    const url = new URL(route.request().url());
    const cors = { "access-control-allow-origin": "*" };
    if (url.pathname === "/health") {
      await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ ok: true, version: 3 }) });
      return;
    }
    if (url.pathname === "/hashes") {
      const rects = (url.searchParams.get("r") ?? "").split(";").filter(Boolean).map((p) => p.split(",").map(Number));
      const etags = rects.map(([ox, oy, w, h]) => { const x = createHash("sha256"); spansFor(ox, oy, w, h).forEach((t) => x.update(t.png)); return `v3:${x.digest("hex")}`; });
      await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ etags }) });
      return;
    }
    const [ox, oy, w, h] = url.pathname.split("/").filter(Boolean).slice(1).map(Number);
    const tiles = spansFor(ox, oy, w, h);
    const x = createHash("sha256"); tiles.forEach((t) => x.update(t.png));
    const etag = `v3:${x.digest("hex")}`;
    if (url.searchParams.get("since") === etag) { await route.fulfill({ status: 304, headers: cors }); return; }
    await route.fulfill({ status: 200, contentType: "application/octet-stream", headers: cors, body: tileBundlePng(tiles) });
  });

  await openSeededBoard(page, { board: boardData, tile: () => currentTile });
  await expect(page.locator(".art-tile")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((t) => !t.hidden && t.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);

  // All-white template; selecting the art computes against black tiles and stores the snapshot.
  await page.evaluate(async ([a, version]) => {
    const indices = new Uint8Array(a.width * a.height).fill(4);
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("gridplace-art-stats", 1);
      req.onupgradeneeded = () => { const s = req.result.createObjectStore("snapped", { keyPath: "key" }); s.createIndex("geometry", "geometryKey", { unique: false }); };
      req.onsuccess = () => {
        const tx = req.result.transaction("snapped", "readwrite");
        tx.objectStore("snapped").put({
          key: a._id,
          geometry: { tx: a.tx, ty: a.ty, px: a.px, py: a.py, width: a.width, height: a.height },
          geometryKey: `${a.tx},${a.ty},${a.px},${a.py},${a.width},${a.height}`,
          width: a.width, height: a.height, indices, palette: [4],
          needed: new Uint32Array([a.width * a.height]),
          algorithm: "wplace-v1", paletteVersion: version, settings: {}, createdAt: Date.now(),
          bytes: indices.byteLength + 4096,
        });
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, [arts[0], PALETTE_VERSION]);

  await page.locator(".art-tile").first().click();
  await expect(page.locator(".shell-inspector")).toContainText("0.0% complete", { timeout: 20000 });
  await page.waitForTimeout(1200);

  const snapFound = await page.evaluate(async (a) => {
    const key = `${a.tx},${a.ty},${a.px},${a.py},${a.width},${a.height}`;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("gridplace-art-baselines", 1);
      req.onsuccess = () => {
        const get = req.result.transaction("snapshots", "readonly").objectStore("snapshots").get(key);
        get.onsuccess = () => resolve(Boolean(get.result));
        get.onerror = () => reject(get.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, arts[0]);
  expect(snapFound, "compute stored a pixel baseline snapshot").toBe(true);

  // Tiles turn white; the redraw diffs against the black baseline.
  currentTile = WHITE;
  await refreshTiles(page);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((t) => !t.hidden && t.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
  await page.waitForTimeout(800);

  const markedRatio = async () => (await markedByArt(page))[0]?.ratio ?? 0;
  await page.getByTestId("compare-btn").click();
  await expect.poll(markedRatio, { timeout: 15_000 }).toBeGreaterThan(0.5);

  // Off/on must NOT reseed: marks persist.
  await page.getByTestId("compare-btn").click();
  await page.waitForTimeout(400);
  await page.getByTestId("compare-btn").click();
  await page.waitForTimeout(1200);
  expect(await markedRatio(), "marks survive a Compare off/on toggle").toBeGreaterThan(0.5);

  // Reopen: tiles still white, stored baseline still black (last compute) -> marks show again.
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((t) => !t.hidden && t.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
  await page.waitForTimeout(1200);
  await page.getByTestId("compare-btn").click();
  await expect.poll(markedRatio, { timeout: 15_000 }).toBeGreaterThan(0.5);
  expect(errors).toEqual([]);
});
