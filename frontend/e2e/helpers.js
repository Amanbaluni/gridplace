import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { KEEP_MS } from "../src/services/persistence.js";
import { TILE_HOST } from "../src/services/tileService.js";
import { solidPng, tileBundlePng } from "./png.mjs";

// The real board (32 arts, ratio 1.9607…), kept as a permanent fixture. Tests import it or seed it
// straight into storage; either way they work on the same board the user has.
export const FIXTURE = JSON.parse(readFileSync(new URL("../tests/fixtures/board-2026-12-11.json", import.meta.url)));

const TILE = solidPng(1000, 1000, [93, 163, 102]);   // an opaque tile the canvas can paint

// Every tile request is answered locally: the tests never depend on wplace being up, and they don't
// paint a thousand 8 KB PNGs through the network. `tile` is a function so a test can swap the picture
// between refreshes, the way a real edit on wplace changes a tile. `onRequest` sees every URL the page
// asks for, which is how e2e/tiles.spec.js counts and orders requests.
export async function stubTiles(page, tile = () => TILE, onRequest = null) {
  await page.route(`${TILE_HOST}/files/**`, (route) => {
    onRequest?.(route.request().url());
    return route.fulfill({ status: 200, contentType: "image/png", body: tile() });
  });
}

// Default stats-origin stub: the background scheduler polls /hashes and may
// fetch bundles on any board now, so the fixture origin must resolve even in
// tests that never open the stats panel. Hashes are a stable constant (no
// seeded templates in those tests, so computes short-circuit before fetching).
// Tests with their own stubStats() register later and win (routes are LIFO).
export async function stubStatsFixture(page) {
  await page.route("https://stats.fixture/**", async (route) => {
    const url = new URL(route.request().url());
    const cors = { "access-control-allow-origin": "*" };
    if (url.pathname === "/health") {
      await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ ok: true, version: 3 }) });
      return;
    }
    if (url.pathname === "/hashes") {
      const rects = (url.searchParams.get("r") ?? "").split(";").filter(Boolean);
      await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ etags: rects.map(() => "fixture") }) });
      return;
    }
    const [ox, oy, w, h] = url.pathname.split("/").filter(Boolean).slice(1).map(Number);
    const tiles = [];
    const tx0 = Math.floor(ox / 1000), ty0 = Math.floor(oy / 1000);
    const tx1 = Math.floor((ox + w - 1) / 1000), ty1 = Math.floor((oy + h - 1) / 1000);
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) tiles.push({ tx, ty, png: TILE });
    await route.fulfill({ status: 200, contentType: "application/octet-stream", headers: cors, body: tileBundlePng(tiles) });
  });
}

// Starts with the real board already saved, in the user's free arrangement.
export async function openBoard(page, board = FIXTURE, tile = () => TILE) {
  await openSeededBoard(page, { board, tile });
  await expect(page.locator(".art-tile")).toHaveCount(board.arts.length);
  // Arts outside the window are deliberately not painted until they come near it, so only the ones
  // on screen have to be done loading.
  // The whole board at once can be a few dozen 1000 x 1000 images, and several test pages may be
  // decoding them on one machine, so this waits well past the app's normal paint time.
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
}

// Seeds storage and opens the page without waiting for anything to paint. `raw` is stored as-is (for
// a test that starts from a broken board); `expiresAt` is when the 30-day deadline runs out.
//
// Seeding happens once per tab: the marker in sessionStorage stops a reload from re-seeding, so a test
// can watch the app wipe or restore storage and see the result instead of the fixture coming back.
export async function openSeededBoard(page, { board = null, raw = null, expiresAt = Date.now() + KEEP_MS, tile = () => TILE, onTileRequest = null } = {}) {
  await page.addInitScript(({ saved, at }) => {
    if (sessionStorage.getItem("gridplace-e2e-seeded") === "1") return;
    localStorage.clear();
    if (saved !== null) localStorage.setItem("gridplace-board", saved);
    localStorage.setItem("gridplace-expires", String(at));
    sessionStorage.setItem("gridplace-e2e-seeded", "1");
  }, { saved: raw ?? (board ? JSON.stringify(board) : null), at: expiresAt });
  await stubTiles(page, tile, onTileRequest);
  await stubStatsFixture(page);
  await page.goto("/");
}

// Opens another tab on the board already in `page`'s browser context: same localStorage, own running app.
export async function openSecondTab(page) {
  const tab = await page.context().newPage();
  await stubTiles(tab);
  await stubStatsFixture(tab);
  await tab.goto("/");
  return tab;
}

// Like openBoard, but wplace tile URLs are rewritten to this page's origin and answered by the test.
// The art canvas and the change overlay are then not cross-origin, so a test can read their pixels;
// the pixels drawn are the same either way.
export async function openBoardReadable(page, board, tileFor) {
  await page.addInitScript(({ saved, at, host }) => {
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      get: src.get,
      set(value) {
        src.set.call(this, String(value).replace(host, location.origin));
      },
    });
    if (sessionStorage.getItem("gridplace-e2e-seeded") === "1") return;
    localStorage.clear();
    localStorage.setItem("gridplace-board", JSON.stringify(saved));
    localStorage.setItem("gridplace-expires", String(at));
    sessionStorage.setItem("gridplace-e2e-seeded", "1");
  }, { saved: board, at: Date.now() + KEEP_MS, host: TILE_HOST });
  await page.route("**/files/s0/tiles/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: tileFor(new URL(route.request().url()).pathname) }));
  await stubStatsFixture(page);
  await page.goto("/");
  await expect(page.locator(".art-tile")).toHaveCount(board.arts.length);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
}

// Ensures the arrangement dock is shown (it is visible at rest in the new
// shell; P toggles it). Kept under its old name so existing specs keep
// working; returns the dock locator.
export async function openToolsPanel(page) {
  const dock = page.locator('[data-testid="dock"]');
  if (!(await dock.isVisible().catch(() => false))) {
    await page.keyboard.press("p");
  }
  await expect(dock).toBeVisible();
  return dock;
}

// Starts empty, the way a first visit looks.
export async function openEmptyBoard(page) {
  await openSeededBoard(page);
}

// Collects errors that should never reach the console. Tests assert this is empty at the end.
export function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

// A tile that is comfortably inside the window, not under the dock, and big enough to grab.
export async function findGrabbableTile(page) {
  const spot = await page.evaluate(() => {
    const w = window.innerWidth, h = window.innerHeight;
    for (const el of document.querySelectorAll(".art-tile")) {
      const r = el.getBoundingClientRect();
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
      if (r.width < 80 || r.height < 80) continue;
      if (x < w * 0.2 || x > w * 0.7 || y < h * 0.2 || y > h * 0.6) continue;
      return { id: el.dataset.id, x, y, width: r.width, height: r.height };
    }
    return null;
  });
  expect(spot, "a large art in the middle of the board").not.toBeNull();
  return spot;
}

export async function tileStyle(page, id) {
  return page.evaluate((artId) => {
    const el = document.querySelector(`.art-tile[data-id="${CSS.escape(artId)}"]`);
    return el && { transform: el.style.transform, width: el.style.width, height: el.style.height };
  }, id);
}

// Bumps every art well past its next 60 s refresh point and asks the tile-version store to check at
// once. Each call moves the clock by ten minutes, not one: the six refresh slots have versions one
// apart, so a one-minute jump can make one slot's next version equal another slot's previous one and
// reuse that tile from the in-memory cache. Ten minutes leaves every slot on a fresh bucket. The
// offset is left in place, so the 5 s checker will not immediately bump the versions back.
export async function refreshTiles(page) {
  await page.evaluate(() => {
    window.__realNow = window.__realNow || Date.now;
    window.__refreshOffset = (window.__refreshOffset || 0) + 10 * 60_000;
    Date.now = () => window.__realNow() + window.__refreshOffset;
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

// Makes the change overlays readable by a screenshot: the art canvases (and the tools) are hidden,
// and the black / white overlays are drawn normally instead of difference-blended over the art. The
// overlays are tainted canvases painted from cross-origin tiles, so their pixels cannot be read
// directly; a screenshot is the honest user-facing view of what is actually on screen.
const OVERLAY_STYLE = `
  .art-canvas, header, [data-testid="dock"], [data-testid="my-arts-panel"], .toast,
  .outline, .name-tag, .resize-handle, .guide, .art-ghost { visibility: hidden !important; }
  .art-tile.showing-changes { background: #000 !important; }
  .change-layer { mix-blend-mode: normal !important; opacity: 1 !important; }
  /* Unchanged tiles dim their whole stack (overlay included) under Compare;
     the measurement wants the raw overlay pixels, so undim for the shot. */
  .art-tile { opacity: 1 !important; }
  /* Paper's board is light: its colour in the 1px gaps between packed tiles
     would read as bright "marked" pixels. Force the dark backdrop the
     bright-neutral cut was written against. */
  .board, .board-wrap { background-color: #000 !important; background-image: none !important; }
`;

export async function markedByArt(page) {
  await page.evaluate((css) => {
    if (document.getElementById("e2e-change-style")) return;
    const style = document.createElement("style");
    style.id = "e2e-change-style";
    style.textContent = css;
    document.head.appendChild(style);
  }, OVERLAY_STYLE);
  // Let the injected styles actually paint before screenshotting (the shot
  // otherwise races the style change and captures the pre-injection frame).
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const shot = await page.screenshot({ scale: "css" });
  return page.evaluate(async ({ dataUrl }) => {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const scaleX = canvas.width / window.innerWidth;
    const scaleY = canvas.height / window.innerHeight;

    const rows = [];
    // Marked pixels are the overlay's white on black (drawn normally by OVERLAY_STYLE): every
    // channel near full strength. Unchanged overlay pixels and the forced black tile backdrop
    // are near zero, and board colours bleeding in at an art's edges under downscaling sit
    // far below this — so a bright-neutral cut separates marks from everything else.
    const isMarked = (i) => data[i] > 180 && data[i + 1] > 180 && data[i + 2] > 180;
    for (const tile of document.querySelectorAll(".art-tile")) {
      if (tile.hidden) continue;
      const rect = tile.getBoundingClientRect();
      const x0 = Math.max(0, Math.round(rect.left * scaleX));
      const y0 = Math.max(0, Math.round(rect.top * scaleY));
      const x1 = Math.min(canvas.width, Math.round(rect.right * scaleX));
      const y1 = Math.min(canvas.height, Math.round(rect.bottom * scaleY));
      let marked = 0, total = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * canvas.width + x) * 4;
          total++;
          if (isMarked(i)) marked++;
        }
      }
      rows.push({
        id: tile.dataset.id,
        width: rect.width, height: rect.height,
        marked, total, ratio: total ? marked / total : 0,
        full: rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
      });
    }
    return rows;
  }, { dataUrl: `data:image/png;base64,${shot.toString("base64")}` });
}
