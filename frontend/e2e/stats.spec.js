import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FIXTURE, openBoard, openEmptyBoard, openToolsPanel, watchErrors } from "./helpers.js";
import { PALETTE_VERSION } from "../src/board/model/wplacePalette.js";
import { rgbaPng, tileBundlePng } from "./png.mjs";

// The stats fetch is answered by a route stub; on WebKit an active service
// worker intercepts it first and the stub never sees the request (same
// reason tiles.spec.js blocks SW).
test.use({ serviceWorkers: "block" });

// Bounds chosen so locateArt lands exactly on the sample spot asserted in
// tests/logic.mjs: tx1464 ty854 px320 py87, 57x65.
const BOUNDS = { north: 28.6, south: 28.59, west: 77.4, east: 77.41 };
// Template: row 0 transparent; rows 1..64: x<28 white, x>=28 black.

function templateFile() {
  const png = rgbaPng(57, 65, (x, y) => {
    if (y === 0) return [0, 0, 0, 0];
    return x < 28 ? [255, 255, 255, 255] : [0, 0, 0, 255];
  });
  return Buffer.from(JSON.stringify({
    id: "stats-fixture",
    schemaVersion: "1",
    name: "Stats Fixture",
    opacity: 1,
    image: { dataUrl: `data:image/png;base64,${png.toString("base64")}`, width: 57, height: 65 },
    bounds: BOUNDS,
    colorMetric: "lab",
    dithering: false,
    useLegacyColors: false,
    colorPaletteMode: "all",
  }));
}

// Live tile for tx1464/ty854: all white, with a 10x10 transparent square over
// the art's top-left (art-relative x0..9, y0..9; row 0 of the art is excluded
// template transparency, rows 1..9 are white target → 90 unpainted).
function liveTile(transparentSquare = true) {
  return rgbaPng(1000, 1000, (x, y) => {
    if (transparentSquare && x >= 320 && x < 330 && y >= 87 && y < 97) return [0, 0, 0, 0];
    return [255, 255, 255, 255];
  });
}

const bundleEtag = (tiles) => {
  const hash = createHash("sha256");
  for (const t of tiles) hash.update(t.png);
  return hash.digest("hex");
};
const tilesFor = (getTile, ox, oy, w, h) => {
  const tx0 = Math.floor(ox / 1000), ty0 = Math.floor(oy / 1000);
  const tx1 = Math.floor((ox + w - 1) / 1000), ty1 = Math.floor((oy + h - 1) / 1000);
  const tiles = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) tiles.push({ tx, ty, png: getTile(tx, ty) });
  return tiles;
};
// Full tile-bundle requests only (hash polls are HEAD-cheap checks, not fetches).
const bundleRequests = (seen) => seen.filter((u) => new URL(u).pathname.startsWith("/art/"));

async function stubStats(page, getTile, seen) {
  await page.route("https://stats.fixture/**", async (route) => {
    const url = new URL(route.request().url());
    seen.push(url.toString());
    const cors = { "access-control-allow-origin": "*" };
    if (url.pathname === "/health") {
      await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ ok: true, version: 2 }) });
      return;
    }
    if (url.pathname === "/hashes") {
      const rects = (url.searchParams.get("r") ?? "").split(";").filter(Boolean).map((p) => p.split(",").map(Number));
      const etags = rects.map(([ox, oy, w, h]) => bundleEtag(tilesFor(getTile, ox, oy, w, h)));
      await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ etags }) });
      return;
    }
    const parts = url.pathname.split("/").filter(Boolean);
    const [ox, oy, w, h] = parts.slice(1).map(Number);
    const tiles = tilesFor(getTile, ox, oy, w, h);
    const etag = bundleEtag(tiles);
    if (url.searchParams.get("since") === etag) {
      await route.fulfill({ status: 304, headers: { ...cors, etag: `"${etag}"` } });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      headers: { ...cors, etag: `"${etag}"` },
      body: tileBundlePng(tiles),
    });
  });
}

test("importing a .wplace snaps its template into IndexedDB", async ({ page }) => {
  const errors = watchErrors(page);
  const seen = [];
  let tile = liveTile();
  await openEmptyBoard(page);
  // Registered after openBoard so this stub wins over the helpers' fixture stub (routes are LIFO).
  await stubStats(page, () => tile, seen);

  await page.getByRole("button", { name: "Add art" }).first().click();
  await page.locator('[role="dialog"] input[type="file"]').setInputFiles({
    name: "stats-fixture.wplace",
    mimeType: "application/json",
    buffer: templateFile(),
  });
  await expect(page.locator('[data-testid="upload-row"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Add 1" }).click();
  await expect(page.locator(".art-tile")).toHaveCount(1);

  // The post-commit snap queue stores the raw-indices record in IndexedDB.
  await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open("gridplace-art-stats", 1);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("snapped")) { db.close(); resolve(0); return; }
      const tx = db.transaction("snapped").objectStore("snapped").getAll();
      tx.onsuccess = () => resolve(tx.result.length);
      tx.onerror = () => resolve(0);
    };
    req.onerror = () => resolve(0);
  })), { timeout: 15_000 }).toBe(1);

  // A lone art already fills the board at zoom 1 — focusing it still works,
  // and focusing alone fetches nothing new (the summary is already current).
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  // Stats are simply there (prototype): the import-time snap queued a compute,
  // so the inspector already carries the numbers with no extra click.
  await expect(page.locator(".shell-inspector")).toContainText("46.7% complete");
  // Esc exits focus even though this lone art fills the board at zoom 1.
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.querySelector(".board")?.hasAttribute("data-focus"))).toBe(false);
  expect(bundleRequests(seen).length, "only the import-time compute fetched stats").toBe(1);
  expect(errors).toEqual([]);
});

test("focused fixture art counts exactly against its snapped template", async ({ page }) => {
  const errors = watchErrors(page);
  const seen = [];
  const art = FIXTURE.arts[0]; // RR Pigga, 498x374 at tx1448 ty816 px727 py954
  let cleared = false;
  // Live tile: all white (cleared=false) — white target half completes,
  // black target half is all incorrect. Cleared=true swaps to transparent.
  await openBoard(page);
  await stubStats(page, () => (cleared
    ? rgbaPng(1000, 1000, () => [0, 0, 0, 0])
    : rgbaPng(1000, 1000, () => [255, 255, 255, 255])), seen);

  // Seed the snapped record (left 200 cols white=4, rest black=0) + baseline.
  await page.evaluate(async (a) => {
    const indices = new Uint8Array(a.width * a.height);
    for (let y = 0; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) indices[y * a.width + x] = x < 200 ? 4 : 0;
    }
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("gridplace-art-stats", 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("snapped", { keyPath: "key" });
        store.createIndex("geometry", "geometryKey", { unique: false });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("snapped", "readwrite");
        tx.objectStore("snapped").put({
          key: a._id,
          geometry: { tx: a.tx, ty: a.ty, px: a.px, py: a.py, width: a.width, height: a.height },
          geometryKey: `${a.tx},${a.ty},${a.px},${a.py},${a.width},${a.height}`,
          width: a.width, height: a.height,
          indices, palette: [4, 0], needed: new Uint32Array([200 * a.height, (a.width - 200) * a.height]),
          algorithm: "wplace-v1", paletteVersion: "bundle64-2026-12-18", settings: {}, createdAt: Date.now(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, art);
  // Focus this art via My Arts: picking closes the dialog and zooms (prototype);
  // the inspector counts in the background with no further click.
  await openToolsPanel(page);
  await page.getByRole("button", { name: "My arts" }).click();
  await page.locator(`[data-testid="art-row-name"][title="${art.name}"]`).click();
  await expect(page.locator('[data-testid="my-arts-panel"]')).toHaveCount(0);
  const panel = page.locator(".shell-inspector");
  await expect(page.locator(".board")).toHaveAttribute("data-focus", "");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("40.2% complete");
  await expect(panel.locator(".counts dd")).toHaveText(["74,800", "111,452", "0"]);
  await expect(panel).not.toContainText("Today:");
  const mapHref = await panel.getByRole("link", { name: /View on wplace/ }).getAttribute("href");
  expect(mapHref).toMatch(/^https:\/\/wplace\.live\/\?lat=-?[\d.]+&lng=-?[\d.]+$/);
  await expect(panel.locator("table tbody tr")).toHaveCount(2);
  await expect(panel.locator("table thead th")).toHaveText(["Colour", "Total", "Left"]);
  await expect(panel.locator("table tbody tr").first()).toContainText("Black");
  await expect(panel.locator("table tbody tr").first()).toContainText("#000000");
  await expect(panel.locator("table tbody tr").last()).toContainText("White");
  await expect(panel.locator("table tbody tr").last()).toContainText("#ffffff");
  await expect(panel).toContainText(" pixels");
  await expect(panel).not.toContainText("target pixels");
  await expect(panel).not.toContainText("Colours remaining");
  expect(bundleRequests(seen).length, "one bundle fetch for the select-triggered count").toBe(1);
  expect(errors).toEqual([]);

  // Manual refresh against a cleared tile.
  cleared = true;
  await panel.getByRole("button", { name: "Refresh statistics" }).click();
  await expect(panel).toContainText("0.0% complete");
  await expect(panel.locator(".counts dd")).toHaveText(["0", "0", "186,252"]);
  expect(bundleRequests(seen).length).toBe(2);
  expect(bundleRequests(seen)[1]).toContain("?_=");

  expect(errors).toEqual([]);
});

test("on a phone viewport the stats sheet anchors to the bottom and hides the Stats button", async ({ page }) => {
  const errors = watchErrors(page);
  const seen = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);
  await stubStats(page, () => rgbaPng(1000, 1000, () => [255, 255, 255, 255]), seen);
  const art = FIXTURE.arts[0];

  // Seed an all-white snapped record for the first fixture art.
  await page.evaluate(async ([a, version]) => {
    const indices = new Uint8Array(a.width * a.height).fill(4);
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("gridplace-art-stats", 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("snapped", { keyPath: "key" });
        store.createIndex("geometry", "geometryKey", { unique: false });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("snapped", "readwrite");
        tx.objectStore("snapped").put({
          key: a._id,
          geometry: { tx: a.tx, ty: a.ty, px: a.px, py: a.py, width: a.width, height: a.height },
          geometryKey: `${a.tx},${a.ty},${a.px},${a.py},${a.width},${a.height}`,
          width: a.width, height: a.height,
          indices, palette: [4], needed: new Uint32Array([a.width * a.height]),
          algorithm: "wplace-v1", paletteVersion: version, settings: {}, createdAt: Date.now(),
          bytes: indices.byteLength + 4096,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, [art, PALETTE_VERSION]);

  await openToolsPanel(page);
  await page.click("#mobileMenuBtn");
  await page.getByTestId("arts-btn").click();
  await page.locator(`[data-testid="art-row-name"][title="${art.name}"]`).click();
  // Picking closed My Arts and zoomed; the stats sheet shows the counts with
  // no further click (background ensure on select).
  await page.click("#mobileMenuBtn");
  await page.locator("#navStats").click();

  const panel = page.locator(".stats-sheet");
  await expect(panel).toContainText("100.0% complete");
  const box = await page.locator(".stats-sheet").boundingBox();
  expect(box.y + box.height, "the bottom sheet ends at the bottom edge").toBeGreaterThan(844 - 60);
  expect(box.y + box.height, "the sheet never runs past the viewport").toBeLessThanOrEqual(844 + 1);
  expect(box.x, "the sheet spans the width").toBeGreaterThanOrEqual(0);
  expect(box.width, "the sheet spans the width").toBeGreaterThanOrEqual(380);
  await expect(page.getByRole("button", { name: /Open statistics/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("exported board carries snapped templates into a fresh browser", async ({ page, browser }) => {
  const errors = watchErrors(page);
  const art = FIXTURE.arts[0];
  // Page 1 needs no stats stub of its own: the helpers' fixture stub answers
  // the scheduler's background hash polls there.
  await openBoard(page);

  // Seed an all-white snapped record for the first fixture art.
  await page.evaluate(async ([a, version]) => {
    const indices = new Uint8Array(a.width * a.height).fill(4);
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("gridplace-art-stats", 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("snapped", { keyPath: "key" });
        store.createIndex("geometry", "geometryKey", { unique: false });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("snapped", "readwrite");
        tx.objectStore("snapped").put({
          key: a._id,
          geometry: { tx: a.tx, ty: a.ty, px: a.px, py: a.py, width: a.width, height: a.height },
          geometryKey: `${a.tx},${a.ty},${a.px},${a.py},${a.width},${a.height}`,
          width: a.width, height: a.height,
          indices, palette: [4], needed: new Uint32Array([a.width * a.height]),
          algorithm: "wplace-v1", paletteVersion: version, settings: {}, createdAt: Date.now(),
          bytes: indices.byteLength + 4096,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, [art, PALETTE_VERSION]);

  await openToolsPanel(page);
  await page.getByRole("button", { name: "Export or import board" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  const exported = readFileSync(await download.path());
  const parsed = JSON.parse(exported.toString("utf8"));
  expect(parsed.statsTemplates?.length).toBe(1);

  // Fresh browser context: no IndexedDB, no board. Import the export there.
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  const errors2 = watchErrors(page2);
  const seen2 = [];
  await openEmptyBoard(page2);
  await stubStats(page2, () => rgbaPng(1000, 1000, () => [255, 255, 255, 255]), seen2);
  await openToolsPanel(page2);
  await page2.getByRole("button", { name: "Export or import board" }).click();
  await page2.locator('[role="dialog"] input[type="file"]').setInputFiles({
    name: "board-export.json",
    mimeType: "application/json",
    buffer: exported,
  });
  await expect(page2.getByRole("dialog", { name: "Restore backup" })).toBeVisible();
  await page2.getByRole("button", { name: `Add ${FIXTURE.arts.length}` }).click();
  await expect(page2.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);

  await openToolsPanel(page2);
  await page2.getByRole("button", { name: "My arts" }).click();
  await page2.locator(`[data-testid="art-row-name"][title="${art.name}"]`).click();
  // Picking closed My Arts; the restored template was computed after import,
  // so the inspector already carries the counts.
  const panel2 = page2.locator(".shell-inspector");
  await expect(panel2).toContainText("100.0% complete");
  await expect(panel2).not.toContainText("Choose this art’s .wplace template");
  expect(errors).toEqual([]);
  expect(errors2).toEqual([]);
  await ctx2.close();
});

test("an art with no captured template prompts for its .wplace file instead of fetching", async ({ page }) => {
  const errors = watchErrors(page);
  const seen = [];
  await openBoard(page);
  await stubStats(page, () => liveTile(false), seen);

  await page.locator(".board").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");

  // Selecting the art asks the scheduler, which finds no template and surfaces
  // the prompt inline in the inspector — still no stats fetch.
  const panel = page.locator(".shell-inspector");
  await expect(panel).toContainText("Choose this art’s .wplace template file once");
  expect(bundleRequests(seen).length, "no stats fetch before a template exists").toBe(0);
  expect(errors).toEqual([]);
});
