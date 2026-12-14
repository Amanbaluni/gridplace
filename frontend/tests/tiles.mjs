// Unit tests for the tile service and the tile maths. Plain Node: the loader is faked, so nothing
// touches the network and the queue can be observed one step at a time.
//
//   node tests/tiles.mjs        (also part of `npm test`)

import assert from "node:assert/strict";
import { TILE_SIZE, createTileService } from "../src/services/tileService.js";
import { planTiles, tooBigToDraw } from "../src/utils/tileDrawing.js";
import { MAX_ART_SIDE } from "../src/board/model/limits.js";

let pass = 0;
const ok = (condition, label) => { assert.ok(condition, label); pass++; };
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); pass++; };

// ---------- planTiles: unchanged maths ----------
{
  const art = { tx: 5, ty: 7, px: 100, py: 200, width: 300, height: 400 };
  const jobs = planTiles(art);
  eq(jobs.length, 1, "an art inside one tile is one job");
  eq(
    { tx: jobs[0].tx, ty: jobs[0].ty, srcX: jobs[0].srcX, srcY: jobs[0].srcY, w: jobs[0].w, h: jobs[0].h, destX: jobs[0].destX, destY: jobs[0].destY },
    { tx: 5, ty: 7, srcX: 100, srcY: 200, w: 300, h: 400, destX: 0, destY: 0 },
    "the whole art comes from one place and is pasted at 0,0",
  );

  // An art that starts 100 px from the end of a tile and is 300 px wide crosses into the next one.
  const across = planTiles({ tx: 0, ty: 0, px: TILE_SIZE - 100, py: 0, width: 300, height: 50 });
  eq(across.length, 2, "an art over a tile edge is two jobs");
  eq([across[0].tx, across[0].srcX, across[0].w, across[0].destX], [0, TILE_SIZE - 100, 100, 0], "first slice is the end of the left tile");
  eq([across[1].tx, across[1].srcX, across[1].w, across[1].destX], [1, 0, 200, 100], "second slice is the start of the right tile");

  const corner = planTiles({ tx: 0, ty: 0, px: TILE_SIZE - 1, py: TILE_SIZE - 1, width: 2, height: 2 });
  eq(corner.length, 4, "an art over a tile corner is four jobs");
  eq(corner.reduce((sum, j) => sum + j.w * j.h, 0), 4, "the slices cover the art exactly");
}

// ---------- the display guard ----------
{
  ok(tooBigToDraw({ width: MAX_ART_SIDE + 1, height: 10 }), "a canvas wider than the cap is refused");
  ok(tooBigToDraw({ width: 10, height: MAX_ART_SIDE + 1 }), "a canvas taller than the cap is refused");
  ok(!tooBigToDraw({ width: MAX_ART_SIDE, height: MAX_ART_SIDE }), "the cap itself is allowed");
  ok(tooBigToDraw({ width: 0, height: 10 }), "an empty canvas is refused");
}

// ---------- the service ----------
// A loader that records every request and can be finished by hand, so ordering and dedupe are
// observed rather than guessed from timings.
function fakeLoader() {
  const calls = [];
  const loader = (url) => new Promise((resolve) => {
    calls.push({ url, resolve });
  });
  return { calls, loader, finish: (i, img = { naturalWidth: TILE_SIZE, naturalHeight: TILE_SIZE }) => calls[i].resolve(img) };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

{
  const { calls, loader, finish } = fakeLoader();
  const service = createTileService({ concurrency: 4, loadImage: loader });
  const a = service.tile(1, 2, "v1", 0);
  const b = service.tile(1, 2, "v1", 2);
  eq(calls.length, 1, "two arts on the same tile share one request");
  finish(0);
  const [first, second] = await Promise.all([a, b]);
  ok(first && first === second, "both callers get the same image");
  eq(calls.length, 1, "no second request after the load");
  const third = await service.tile(1, 2, "v1");
  eq(calls.length, 1, "a later caller is served from the decoded-byte cache");
  ok(third === first, "same image again");
  const fourth = service.tile(1, 2, "v2");
  eq(calls.length, 2, "a new version is a new request");
  finish(1);
  await fourth;
  eq(service.stats().cached, 2, "both versions are cached");
}

{
  // concurrency is a hard cap, and the queue drains in priority order
  const { calls, loader, finish } = fakeLoader();
  const service = createTileService({ concurrency: 1, loadImage: loader });
  const far = service.tile(9, 9, "", 2);
  const onScreen = service.tile(1, 1, "", 0);
  const near = service.tile(5, 5, "", 1);
  eq(calls.length, 1, "only one request starts with a cap of one");
  eq(calls[0].url.includes("/9/9.png"), true, "the first request is the one that was already running");
  finish(0);
  await tick();
  eq(calls.length, 2, "the next request starts as soon as one finishes");
  ok(calls[1].url.includes("/1/1.png"), "the on-screen tile goes before the near one");
  finish(1);
  await tick();
  ok(calls[2].url.includes("/5/5.png"), "then the near tile, then the far one");
  finish(2);
  await Promise.all([far, onScreen, near]);
}

{
  // an art that becomes visible while its tile is queued moves up the queue
  const { calls, loader, finish } = fakeLoader();
  const service = createTileService({ concurrency: 1, loadImage: loader });
  const busy = service.tile(0, 0, "", 2);
  const slow = service.tile(7, 7, "", 2);
  const urgent = service.tile(8, 8, "", 2);
  service.tile(8, 8, "", 0);                    // the same tile is now on screen
  finish(0);
  await tick();
  ok(calls[1].url.includes("/8/8.png"), "the tile that came on screen jumps the queue");
  finish(1);
  await tick();
  finish(2);
  await Promise.all([busy, slow, urgent]);
}

{
  // paused: nothing starts; resumed: the queue drains
  const { calls, loader, finish } = fakeLoader();
  const service = createTileService({ concurrency: 2, loadImage: loader });
  service.pause("hidden");
  const one = service.tile(1, 1);
  const two = service.tile(2, 2);
  await tick();
  eq(calls.length, 0, "a hidden tab starts no requests");
  eq(service.stats().waiting, 2, "both stay queued");
  service.resume("hidden");
  eq(calls.length, 2, "resuming starts them");
  finish(0); finish(1);
  await Promise.all([one, two]);
  eq(service.stats().paused.length, 0, "no pause reasons are left");
}

{
  // the byte budget evicts the least recently used tile
  const { calls, loader, finish } = fakeLoader();
  const tileBytes = TILE_SIZE * TILE_SIZE * 4;
  const service = createTileService({ concurrency: 4, maxBytes: tileBytes * 2, loadImage: loader });
  const first = service.tile(1, 1);
  finish(0); await first;
  const second = service.tile(2, 2);
  finish(1); await second;
  await service.tile(1, 1);                     // touch the first one: 2 and 1 are both warm
  eq(calls.length, 2, "both tiles fit in the budget");
  const third = service.tile(3, 3);             // this needs room: the least recently used goes
  finish(2); await third;
  const stats = service.stats();
  ok(stats.bytes <= tileBytes * 2, "the byte budget is respected");
  eq(stats.cached, 2, "one tile was evicted");
  calls.length = 0;
  const again = service.tile(2, 2);             // the one nobody touched is the one that went
  eq(calls.length, 1, "the evicted tile is requested again");
  calls[0].resolve({ naturalWidth: TILE_SIZE, naturalHeight: TILE_SIZE });
  ok(await again, "and is loaded again");
}

{
  // a cancelled wave resolves everyone with null and does not cache
  const { calls, loader, finish } = fakeLoader();
  const service = createTileService({ concurrency: 1, loadImage: loader });
  const running = service.tile(1, 1, "old", 0);
  const queued = service.tile(2, 2, "old", 0);
  service.abortAll();
  eq(await queued, null, "a queued job from the cancelled wave resolves null");
  finish(0);
  eq(await running, null, "an in-flight job resolves null too");
  eq(service.stats().cached, 0, "a cancelled picture is not cached");
  const fresh = service.tile(1, 1, "new", 0);
  await tick();
  eq(calls.length, 2, "the new wave asks again, for the new version");
  finish(1);
  ok(await fresh, "and gets its picture");
}

{
  // a failed tile is not cached, so the next attempt really retries
  const { calls, loader } = fakeLoader();
  const service = createTileService({ concurrency: 1, loadImage: loader });
  const failed = service.tile(4, 4);
  calls[0].resolve(null);
  eq(await failed, null, "a failed tile resolves null");
  eq(service.stats().cached, 0, "and is not cached");
  service.tile(4, 4);
  eq(calls.length, 2, "asking again starts a new request");
}

console.log(`${pass} tile checks passed`);
