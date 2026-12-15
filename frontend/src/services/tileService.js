// One place that decides when a wplace tile is requested, so the board never asks for the same
// picture twice and never fires a hundred requests at once.
//
// Rules (see the rework's audit, R7-R10):
//   * dedupe: one request per tx/ty/version, shared by every art that needs it
//   * order: visible art first, then the arts just off screen, then the rest; same order inside a
//     level, so a board that is scrolled back and forth stays fair
//   * at most `concurrency` requests at a time (4 is what Chrome itself allows per host)
//   * a decoded-byte budget instead of a count: a 1000 x 1000 tile is 4 MB decoded, so "keep 20
//     tiles" means nothing next to a budget
//   * paused while the tab is hidden, offline or on a metered connection; resumed on the matching
//     event, without losing the queue
//   * a wave can be cancelled as a whole (`abortAll`), which is what a fresh refresh does: the old
//     pictures are dropped instead of racing the new ones

import { TILE_CACHE_RESERVE_BYTES } from "../board/model/limits.js";

export const TILE_SIZE = 1000;
export const TILE_HOST = "https://backend.wplace.live";
export const TILE_URL = (tx, ty, version = "") =>
  `${TILE_HOST}/files/s0/tiles/${tx}/${ty}.png${version ? `?t=${version}` : ""}`;
// The cache key for one tile. One definition, so a draw can pin exactly the keys it is using.
export const tileKey = (tx, ty, version = "") => `${tx}/${ty}${version ? `:${version}` : ""}`;

// 48 MB (the memory model's tile-cache reserve, so the budget and the accounting cannot drift):
// a 2048 px art spans 3 x 3 tiles (36 MB decoded), so a smaller budget could not keep one art's
// picture for the length of a refresh wave — let alone share a tile between two arts.
const DEFAULT_MAX_BYTES = TILE_CACHE_RESERVE_BYTES;
// A request that neither loads nor errors (a dropped connection, a carrier handoff, a proxy that never
// answers) would otherwise hold one of the four slots for ever.
const LOAD_TIMEOUT_MS = 15_000;

const bytesOf = (img) => (img.naturalWidth || img.width || 0) * (img.naturalHeight || img.height || 0) * 4;

// The real loader: an Image without crossOrigin (that is what lets wplace answer). A timed-out request
// is abandoned: `src = ""` releases it, and the queue gets its slot back.
function browserLoad(url, timeoutMs = LOAD_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const img = new Image();
    let timer = 0;
    const finish = (value) => {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      resolve(value);
    };
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    timer = setTimeout(() => { img.src = ""; finish(null); }, timeoutMs);
    img.src = url;
  });
}

// Reasons that pause the queue. A counter, not a boolean, because hidden + offline can overlap.
const PAUSE_HIDDEN = "hidden", PAUSE_OFFLINE = "offline", PAUSE_SAVE_DATA = "saveData";

export function createTileService({
  concurrency = 4,
  maxBytes = DEFAULT_MAX_BYTES,
  loadImage = browserLoad,
  url = TILE_URL,
} = {}) {
  const cache = new Map();          // key -> { img, bytes }  (insertion order = LRU order)
  const inflight = new Map();       // key -> job
  const waiting = [];               // jobs not started yet
  const pauses = new Set();
  const held = new Map();           // key -> how many draws are using it right now
  let active = 0;
  let used = 0;
  let generation = 0;               // bumped by abortAll: jobs from an older generation never start

  // A tile a draw is waiting for must survive the budget until the draw has painted it; without this,
  // fetching the next slice of a big art evicts the slice before it. Counted, because arts share tiles.
  function hold(key) {
    held.set(key, (held.get(key) || 0) + 1);
  }
  function release(key) {
    const count = held.get(key);
    if (count === undefined) return;
    if (count <= 1) held.delete(key); else held.set(key, count - 1);
  }

  function evict() {
    // Map order is good enough as an LRU: every read re-inserts the entry. Pinned entries are skipped
    // rather than breaking the loop, so the cache can go over budget while a wave is being painted.
    while (used > maxBytes) {
      let victim = null;
      for (const entry of cache) {
        if (!held.has(entry[0])) { victim = entry; break; }
      }
      if (!victim) return;
      cache.delete(victim[0]);
      used -= victim[1].bytes;
    }
  }

  function remember(key, img) {
    const bytes = bytesOf(img);
    if (!bytes) return;             // an image that loaded with no size is not a picture
    const previous = cache.get(key);
    if (previous) { used -= previous.bytes; cache.delete(key); }
    cache.set(key, { img, bytes });
    used += bytes;
    evict();
  }

  function take(key) {
    const entry = cache.get(key);
    if (!entry) return undefined;
    cache.delete(key);              // re-insert so it becomes the most recently used
    cache.set(key, entry);
    return entry.img;
  }

  function pump() {
    while (!pauses.size && active < concurrency && waiting.length) {
      // the lowest priority number wins; ties stay in the order they were asked for
      let pick = 0;
      for (let i = 1; i < waiting.length; i++) if (waiting[i].priority < waiting[pick].priority) pick = i;
      const job = waiting.splice(pick, 1)[0];
      if (job.generation !== generation) { job.settle(null); continue; }
      start(job);
    }
  }

  function start(job) {
    active++;
    job.started = true;
    Promise.resolve(loadImage(job.url, LOAD_TIMEOUT_MS)).then(
      (img) => job.settle(img),
      () => job.settle(null),
    );
  }

  // `priority`: 0 = on screen, 1 = just off screen (or a preview the user asked for), 2 = far away.
  function tile(tx, ty, version = "", priority = 2) {
    const key = tileKey(tx, ty, version);
    const hit = take(key);
    if (hit) return Promise.resolve(hit);
    const pending = inflight.get(key);
    if (pending) {
      if (priority < pending.priority) pending.priority = priority;   // a nearer art needs it too
      return pending.promise;
    }
    let job;
    const promise = new Promise((resolve) => {
      // Settling is idempotent: a cancelled job is answered as soon as it is cancelled, and the load
      // that finishes later must not decrement the concurrency count a second time.
      let settled = false;
      const settle = (img) => {
        if (settled) return;
        settled = true;
        if (job.started) active--;
        if (inflight.get(key) === job) inflight.delete(key);
        // a cancelled wave must not fill the cache with pictures nobody asked for any more
        if (img && job.generation === generation) remember(key, img);
        resolve(img);
        pump();
      };
      job = { key, url: url(tx, ty, version), priority, generation, started: false, settle };
    });
    job.promise = promise;
    inflight.set(key, job);
    waiting.push(job);
    pump();
    return promise;
  }

  function pause(reason) {
    pauses.add(reason);
  }

  function resume(reason) {
    pauses.delete(reason);
    pump();
  }

  // A fresh refresh wave: everything queued or in flight from before is answered with null, so an
  // old picture can never overwrite a new one. The loads themselves finish (an Image cannot be
  // cancelled) but their results are thrown away instead of cached, and the slots they held are free
  // again at once — a cancelled wave must not stall the queue at `concurrency` for ever.
  function abortAll() {
    generation++;
    const jobs = [...inflight.values()];
    inflight.clear();
    for (const job of jobs) job.settle(null);
    for (const job of waiting.splice(0)) job.settle(null);
    pump();
  }

  function stats() {
    return { cached: cache.size, bytes: used, active, waiting: waiting.length, paused: [...pauses], held: held.size };
  }

  // Test seam: drop the queue and the cache without touching the environment holds (hidden, offline,
  // save-data). The app never calls this; a suite that shares the module singleton can start clean.
  function reset() {
    abortAll();
    cache.clear();
    used = 0;
    held.clear();
  }

  return { tile, hold, release, pause, resume, abortAll, reset, stats, clear: () => { cache.clear(); used = 0; } };
}

// The board's own service. Built here so every art, preview and list shares one queue; the browser
// listeners are attached below and left off under Node, where the tests build their own service.
export const tileService = createTileService();

if (typeof document !== "undefined" && typeof window !== "undefined") {
  const sync = () => {
    if (document.hidden) tileService.pause(PAUSE_HIDDEN); else tileService.resume(PAUSE_HIDDEN);
    if (navigator.onLine === false) tileService.pause(PAUSE_OFFLINE); else tileService.resume(PAUSE_OFFLINE);
    if (navigator.connection?.saveData) tileService.pause(PAUSE_SAVE_DATA); else tileService.resume(PAUSE_SAVE_DATA);
  };
  sync();
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("online", sync);
  window.addEventListener("offline", sync);
  // A metered connection can be switched on while the page is open (a hotspot, Save-Data, a slow
  // network); without this the queue would keep loading 4 MB tiles it has been told to spare.
  navigator.connection?.addEventListener?.("change", sync);
}
