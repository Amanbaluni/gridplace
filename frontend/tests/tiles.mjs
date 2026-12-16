// Unit tests for the tile service and the tile maths. Plain Node: the loader is faked, so nothing
// touches the network and the queue can be observed one step at a time.
//
//   node tests/tiles.mjs        (also part of `npm test`)

import assert from "node:assert/strict";
import { TILE_SIZE, TILE_URL, createTileService } from "../src/services/tileService.js";
import { planTiles, tooBigToDraw, covers } from "../src/utils/tileDrawing.js";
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
  eq(calls[0].url, TILE_URL(9, 9, ""), "the first request is the one that was already running");
  finish(0);
  await tick();
  eq(calls.length, 2, "the next request starts as soon as one finishes");
  eq(calls[1].url, TILE_URL(1, 1, ""), "the on-screen tile goes before the near one");
  finish(1);
  await tick();
  eq(calls[2].url, TILE_URL(5, 5, ""), "then the near tile, then the far one");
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
  eq(calls[1].url, TILE_URL(8, 8, ""), "the tile that came on screen jumps the queue");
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

{
  // a request that never settles must not keep a slot for ever
  const calls = [];
  const service = createTileService({
    concurrency: 1,
    loadImage: (url) => new Promise((resolve) => calls.push({ url, resolve })),   // never resolved by itself
  });
  const stuck = service.tile(1, 1, "", 0);
  await tick();
  const queued = service.tile(2, 2, "", 0);
  eq(calls.length, 1, "the one slot is busy with a request that never answers");
  eq(service.stats().active, 1);
  service.abortAll();
  eq(service.stats().active, 0, "cancelling frees the slot although the load is still out");
  eq(await stuck, null, "the cancelled caller is answered");
  eq(await queued, null, "so is the one that was waiting behind it");
  const next = service.tile(3, 3, "", 0);
  await tick();
  eq(calls.length, 2, "the queue works again");
  calls[1].resolve({ naturalWidth: TILE_SIZE, naturalHeight: TILE_SIZE });
  await next;
  eq(service.stats().active, 0, "and the count goes back to zero");
}

{
  // an image that loads with no pixels is not a picture: it must not take space in the cache
  const { calls, loader } = fakeLoader();
  const service = createTileService({ concurrency: 1, loadImage: loader });
  const empty = service.tile(3, 3, "", 0);
  calls[0].resolve({ naturalWidth: 0, naturalHeight: 0, width: 0, height: 0 });
  await empty;
  eq(service.stats().cached, 0, "a 0x0 image is not cached");
  eq(service.stats().bytes, 0, "and takes no space");
}

{
  // clear() is generation-scoped (L-03): the cache empties at once, in-flight callers still get
  // their picture, but a load that started before the clear must not re-cache its result.
  const { calls, loader, finish } = fakeLoader();
  const service = createTileService({ concurrency: 2, loadImage: loader });
  const one = service.tile(4, 4, "v1");
  finish(0);
  await one;
  const inFlight = service.tile(5, 5, "v1");
  eq(service.stats().cached, 1, "one tile is cached before the clear");
  service.clear();
  eq(service.stats().cached, 0, "clear drops the cache at once");
  finish(1);
  ok(await inFlight, "the in-flight caller still receives its picture");
  eq(service.stats().cached, 0, "but the pre-clear load does not re-cache");
  const again = service.tile(5, 5, "v1");
  eq(calls.length, 3, "asking again after the clear really re-requests");
  finish(2);
  await again;
  eq(service.stats().cached, 1, "and the fresh load caches normally");
}

{
  // Releasing the last pin brings an over-budget cache back inside the budget at once (L-03),
  // instead of waiting for the next load to trigger eviction. Over-budget happens when held
  // tiles alone exceed it: eviction can skip pinned entries but finds no victim until release.
  const { loader, finish } = fakeLoader();
  const tileBytes = TILE_SIZE * TILE_SIZE * 4;
  const service = createTileService({ concurrency: 4, maxBytes: tileBytes, loadImage: loader });
  service.hold("1/1");
  service.hold("2/2");
  const one = service.tile(1, 1);
  const two = service.tile(2, 2);
  finish(0); await one;
  finish(1); await two;
  eq(service.stats().cached, 2, "both pinned tiles stay cached, over the one-tile budget");
  service.release("1/1");
  eq(service.stats().cached, 1, "releasing a pin evicts back to budget immediately");
  ok(service.stats().bytes <= tileBytes, "and the byte budget holds again");
  service.release("2/2");
}

{
  // a tile a draw is holding cannot be evicted by the next one
  const { calls, loader, finish } = fakeLoader();
  const tileBytes = TILE_SIZE * TILE_SIZE * 4;
  const service = createTileService({ concurrency: 4, maxBytes: tileBytes, loadImage: loader });
  service.hold("1/1");
  const held = service.tile(1, 1);
  finish(0);
  await held;
  const other = service.tile(2, 2);              // would push the first one out
  finish(1);
  await other;
  const kept = service.tile(1, 1);               // still warm, even over budget
  eq(calls.length, 2, "the pinned tile was not dropped");
  ok(await kept, "and is served from the cache");
  service.release("1/1");
  const after = service.tile(3, 3);
  finish(2);
  await after;
  ok(service.stats().bytes <= tileBytes, "releasing the pin lets the budget win again");
  eq(service.stats().held, 0, "no held keys are left");
}

{
  // a short tile does not cover the slice it was asked for
  const job = { tx: 0, ty: 0, srcX: 900, srcY: 0, w: 100, h: 50 };
  ok(covers({ naturalWidth: 1000, naturalHeight: 1000 }, job), "a full tile covers the slice");
  ok(!covers({ naturalWidth: 800, naturalHeight: 1000 }, job), "a tile cut off on the right does not");
  ok(!covers({ naturalWidth: 1000, naturalHeight: 40 }, job), "a tile cut off at the bottom does not");
  ok(!covers(null, job), "a failed tile does not");
  ok(covers({ width: 1000, height: 1000 }, job), "an image that reports width/height instead of natural ones works too");
}

// ---------- priority aging (L-02): a far tile passed over repeatedly is promoted, and a tile
// waiting past the hard deadline goes first outright (FIFO among its new peers) ----------
{
  const { calls, loader, finish } = fakeLoader();
  const service = createTileService({ concurrency: 1, loadImage: loader });
  const blocker = service.tile(0, 0, "", 0);              // running
  const far = service.tile(9, 9, "", 2);                  // waiting from the start
  const nearJobs = Array.from({ length: 9 }, (_, i) => service.tile(20 + i, 0, "", 1));
  finish(0); await tick();                                // blocker done; a near tile starts (far passed over)
  eq(calls[1].url, TILE_URL(20, 0, ""), "near tiles go before a freshly queued far tile");
  for (let i = 1; i <= 8; i++) { finish(i); await tick(); }
  eq(calls.length, 10, "one request at a time throughout");
  eq(calls[9].url, TILE_URL(9, 9, ""), "after 8 passes the far tile is promoted ahead of the remaining near tile");
  finish(9); await tick();
  eq(calls[10].url, TILE_URL(28, 0, ""), "the last near tile runs after the promoted far tile");
  finish(10);
  await Promise.all([blocker, far, ...nearJobs]);
}

{
  const realNow = performance.now;
  let fakeNow = 1000;
  performance.now = () => fakeNow;
  try {
    const { calls, loader, finish } = fakeLoader();
    const service = createTileService({ concurrency: 1, loadImage: loader });
    const blocker = service.tile(0, 0, "", 0);
    const far = service.tile(9, 9, "", 2);
    const onScreen = service.tile(1, 1, "", 0);
    fakeNow += 6000;                                      // far has now waited past the hard deadline
    finish(0); await tick();
    eq(calls[1].url, TILE_URL(9, 9, ""), "a far tile waiting past the deadline goes before a fresh on-screen tile");
    finish(1); await tick();
    finish(2);
    await Promise.all([blocker, far, onScreen]);
  } finally {
    performance.now = realNow;
  }
}

console.log(`${pass} tile checks passed`);
