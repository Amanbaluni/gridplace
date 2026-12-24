// What the board asks wplace for, and how often.
//
// The tile service is supposed to do four things that only show up in a real browser: one request per
// tile (not per art), nothing for arts that are far off screen, nothing at all when the window changes
// shape, and one fresh request per visible tile after a refresh wave. Each of those is a request
// counter here, recorded by the stub route that answers the requests.

import { expect, test } from "@playwright/test";
import { FIXTURE, openSeededBoard, refreshTiles, watchErrors } from "./helpers.js";
import { reconcile } from "../src/board/model/layout/reconcile.js";
import { planTiles } from "../src/utils/tileDrawing.js";
import { slotFor } from "../src/services/tileRefresh.js";
import { KEEP_MS } from "../src/services/persistence.js";
import { TILE_HOST } from "../src/services/tileService.js";
import { solidPng } from "./png.mjs";

// The production build registers its service worker. Once it controls the page, WebKit sends the
// page's image requests through it before the test's route stubs see them, so a refreshed tile would
// get the preview server's index.html instead of the stub picture. These tests are about the tile
// service, not offline caching, so the worker stays out of the way.
test.use({ serviceWorkers: "block" });

const RATIO = 16 / 9;

// The tiles an art is made of, as "tx/ty" (the path the request goes to; the version is the query).
const tilesOf = (art) => new Set(planTiles(art).map((job) => `${job.tx}/${job.ty}`));

// A record of the tile requests a page makes, filled by `openSeededBoard`'s `onTileRequest`.
function requestLog() {
  const urls = [];
  return {
    urls,
    record: (url) => urls.push(url),
    clear: () => { urls.length = 0; },
    // "tx/ty" for every request: .../files/s0/tiles/<tx>/<ty>.png?t=<version>
    tiles: () => urls.map((href) => {
      const [tx, file] = new URL(href).pathname.split("/tiles/")[1].split("/");
      return `${tx}/${file.replace(".png", "")}`;
    }),
  };
}

// Five arts on exactly one 1000 x 1000 tile, all in the same refresh slot (so they share a version
// too). One tile -> one request, on the first paint and on every refresh after it.
const SLOT = slotFor("shared-0");
const SAME_SLOT_IDS = [];
for (let i = 0; SAME_SLOT_IDS.length < 5; i++) {
  const id = `shared-${i}`;
  if (slotFor(id) === SLOT) SAME_SLOT_IDS.push(id);
}

function sharedTileBoard() {
  const arts = SAME_SLOT_IDS.map((id, i) => ({
    _id: id,
    name: `Shared tile ${i + 1}`,
    tx: 900, ty: 900, px: 100 + i * 10, py: 100 + i * 5, width: 300, height: 200,
  }));
  return { type: "gridplace-board", version: 1, exportedAt: "2026-12-14T00:00:00.000Z", arts, layout: reconcile(null, arts, RATIO), ratio: RATIO };
}

const visibleIds = (page) => page.evaluate(() =>
  [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden).map((tile) => tile.dataset.id));

const waitForPaint = (page) => expect.poll(() => page.evaluate(() =>
  [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
), { timeout: 30_000 }).toBe(0);

test("five arts on one tile make one request, and one more after a refresh", async ({ page }) => {
  const errors = watchErrors(page);
  const log = requestLog();
  await openSeededBoard(page, { board: sharedTileBoard(), onTileRequest: log.record });
  await expect(page.locator(".art-tile")).toHaveCount(5);
  await waitForPaint(page);
  expect(SAME_SLOT_IDS).toHaveLength(5);            // the ids really share a refresh slot
  expect(log.tiles(), "one tile, one request, however many arts use it").toEqual(["900/900"]);

  // A refresh is one more request for the same tile, not one per art.
  log.clear();
  await refreshTiles(page);
  await expect.poll(() => log.urls.length, { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(500);
  expect(log.tiles()).toEqual(["900/900"]);
  expect(errors).toEqual([]);
});

test("resizing the window asks for nothing new", async ({ page }) => {
  const errors = watchErrors(page);
  const log = requestLog();
  await openSeededBoard(page, { board: sharedTileBoard(), onTileRequest: log.record });
  await expect(page.locator(".art-tile")).toHaveCount(5);
  await waitForPaint(page);

  log.clear();
  await page.setViewportSize({ width: 900, height: 640 });
  await page.waitForTimeout(800);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(800);
  expect(log.urls, "moving tiles in CSS must not reload them").toEqual([]);
  expect(errors).toEqual([]);
});

test("a zoomed-in refresh only asks for the tiles that are near the screen", async ({ page }) => {
  const errors = watchErrors(page);
  const log = requestLog();
  await openSeededBoard(page, { board: FIXTURE, onTileRequest: log.record });
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await waitForPaint(page);

  // Paint the whole board once, then settle far past the next refresh boundary, so the counting
  // window below cannot catch a natural tick.
  await refreshTiles(page);
  await page.waitForTimeout(1500);

  // Zoom into the middle of the board until most of it is outside the window.
  const centre = await page.evaluate(() => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 }));
  await page.mouse.move(centre.x, centre.y);
  for (let i = 0; i < 10; i++) {
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(40);
  }
  // Let any in-flight loads from the zoom-in land before clearing the log:
  // under parallel-worker load they can otherwise arrive after the clear and
  // masquerade as zoom-out requests.
  await page.waitForTimeout(2000);
  const onScreen = await visibleIds(page);
  expect(onScreen.length, "some arts are off screen now").toBeLessThan(FIXTURE.arts.length);
  expect(onScreen.length).toBeGreaterThan(0);

  // Zooming in shows no new tiles (nothing hidden was brought in), so the request log stays put.
  log.clear();
  await page.mouse.wheel(0, 240);            // a little back out: still no redraw
  await page.waitForTimeout(1000);
  expect(log.urls, "zooming does not re-request tiles").toEqual([]);

  // A refresh only asks for tiles that belong to an art the board is showing.
  const wanted = new Set();
  for (const id of onScreen) {
    const art = FIXTURE.arts.find((candidate) => candidate._id === id);
    for (const tile of tilesOf(art)) wanted.add(tile);
  }
  await refreshTiles(page);
  await expect.poll(() => log.urls.length, { timeout: 20_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);

  const asked = new Set(log.tiles());
  const everyTile = new Set(FIXTURE.arts.flatMap((art) => [...tilesOf(art)]));
  expect([...asked].filter((tile) => !wanted.has(tile)), "tiles of hidden arts").toEqual([]);
  expect(asked.size).toBeLessThan(everyTile.size);
  expect(new Set(log.urls).size, "no duplicate requests inside one wave").toBe(log.urls.length);
  expect(errors).toEqual([]);
});

// A refresh supersedes the draw that is still loading. That old draw must neither paint its late tile
// over the new picture nor enter the retry ladder: one request per version, and the newest picture wins.
test("a superseded draw paints nothing late and does not retry", async ({ page }) => {
  const errors = watchErrors(page);
  const RED = solidPng(1000, 1000, [200, 30, 30]);
  const GREEN = solidPng(1000, 1000, [30, 200, 30]);
  const arts = [{ _id: "slow-0", name: "Slow art", tx: 700, ty: 700, px: 10, py: 10, width: 300, height: 200 }];
  const board = {
    type: "gridplace-board", version: 1, exportedAt: "2026-12-15T00:00:00.000Z",
    arts, layout: reconcile(null, arts, RATIO), ratio: RATIO,
  };

  // The app's canvases are readable only when the tile URLs stay on this page's origin, and a solid
  // colour per version is what makes "who painted last" visible.
  await page.addInitScript(({ saved, at, host }) => {
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      get: src.get,
      set(value) {
        src.set.call(this, String(value).replace(host, location.origin));
      },
    });
    localStorage.clear();
    localStorage.setItem("gridplace-board", JSON.stringify(saved));
    localStorage.setItem("gridplace-expires", String(at));
  }, { saved: board, at: Date.now() + KEEP_MS, host: TILE_HOST });

  const urls = [];
  let releaseFirst;
  const firstAnswered = new Promise((resolve) => { releaseFirst = resolve; });
  // The scheduler's contract handshake must not hit real DNS in this custom-seeded test.
  await page.route("https://stats.fixture/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, version: 3 }) }));
  await page.route("**/files/s0/tiles/**", async (route) => {
    urls.push(route.request().url());
    if (urls.length === 1) {
      // The first version's tile arrives only after the refresh has painted the second one.
      await firstAnswered;
      return route.fulfill({ status: 200, contentType: "image/png", body: RED });
    }
    return route.fulfill({ status: 200, contentType: "image/png", body: GREEN });
  });
  await page.goto("/");

  // The first draw is waiting on its tile, so nothing has been painted yet.
  await expect.poll(() => urls.length, { timeout: 15_000 }).toBe(1);
  await expect(page.locator(".art-tile.loading")).toHaveCount(1);

  // A refresh moves the version: the second draw asks for the same tile under the new version.
  await refreshTiles(page);
  await expect.poll(() => urls.length, { timeout: 15_000 }).toBe(2);
  await expect(page.locator(".art-tile.loading")).toHaveCount(0, { timeout: 15_000 });
  const pixel = () => page.evaluate(() => {
    const data = document.querySelector(".art-canvas").getContext("2d").getImageData(20, 20, 1, 1).data;
    return [data[0], data[1], data[2]];
  });
  expect(await pixel(), "the new version is what is on the canvas").toEqual([30, 200, 30]);

  // Now let the superseded version's tile land. It must be thrown away, not drawn.
  releaseFirst();
  await page.waitForTimeout(500);
  expect(await pixel(), "a late tile from the superseded draw must not repaint").toEqual([30, 200, 30]);

  // Past the first retry delay: a cancelled draw is not a missing tile, so the superseded tile is
  // never asked for a second time. A refresh slot can roll over to a new version while we wait —
  // that is a fresh picture, not a retry — so only a repeated version would be a bug.
  // Intentional: this waits out the real 4s first-retry delay to prove no retry was scheduled.
  await page.waitForTimeout(5000);
  expect(urls.filter((url) => url === urls[0]), "the superseded tile is not re-requested").toHaveLength(1);
  expect(new Set(urls).size, "no version is requested twice").toBe(urls.length);
  expect(errors).toEqual([]);
});
