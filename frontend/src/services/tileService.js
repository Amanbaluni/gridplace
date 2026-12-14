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

export const TILE_SIZE = 1000;
export const TILE_HOST = "https://backend.wplace.live";
export const TILE_URL = (tx, ty, version = "") =>
  `${TILE_HOST}/files/s0/tiles/${tx}/${ty}.png${version ? `?t=${version}` : ""}`;

// 24 MB keeps about six tiles' worth of decoded pixels around, which covers the sharing inside one
// refresh wave (arts that sit on the same tile) with room to spare, without holding the board's
// whole picture in memory.
export const DEFAULT_MAX_BYTES = 24 * 1024 * 1024;

const bytesOf = (img) => (img.naturalWidth || img.width || 0) * (img.naturalHeight || img.height || 0) * 4;

// The real loader: an Image without crossOrigin (that is what lets wplace answer).
function browserLoad(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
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
  let active = 0;
  let used = 0;
  let generation = 0;               // bumped by abortAll: jobs from an older generation never start

  function evict() {
    // Map order is good enough as an LRU: every read re-inserts the entry.
    while (used > maxBytes && cache.size) {
      const [key, entry] = cache.entries().next().value;
      cache.delete(key);
      used -= entry.bytes;
    }
  }

  function remember(key, img) {
    const previous = cache.get(key);
    if (previous) { used -= previous.bytes; cache.delete(key); }
    const bytes = bytesOf(img);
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
      if (job.generation !== generation) { job.resolve(null); continue; }
      start(job);
    }
  }

  function start(job) {
    active++;
    const done = (img) => {
      active--;
      if (inflight.get(job.key) === job) inflight.delete(job.key);
      // a cancelled wave must not fill the cache with pictures nobody asked for any more
      if (img && job.generation === generation) remember(job.key, img);
      job.resolve(img);
      pump();
    };
    Promise.resolve(loadImage(job.url)).then(done, () => done(null));
  }

  // `priority`: 0 = on screen, 1 = just off screen (or a preview the user asked for), 2 = far away.
  function tile(tx, ty, version = "", priority = 2) {
    const key = `${tx}/${ty}${version ? `:${version}` : ""}`;
    const hit = take(key);
    if (hit) return Promise.resolve(hit);
    const pending = inflight.get(key);
    if (pending) {
      if (priority < pending.priority) pending.priority = priority;   // a nearer art needs it too
      return pending.promise;
    }
    let job;
    const promise = new Promise((resolve) => {
      job = { key, url: url(tx, ty, version), priority, generation, resolve };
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
  // cancelled) but their results are thrown away instead of cached.
  function abortAll() {
    generation++;
    for (const job of inflight.values()) job.resolve(null);
    inflight.clear();
    for (const job of waiting.splice(0)) job.resolve(null);
    pump();
  }

  function stats() {
    return { cached: cache.size, bytes: used, active, waiting: waiting.length, paused: [...pauses] };
  }

  return { tile, pause, resume, abortAll, stats, clear: () => { cache.clear(); used = 0; } };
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
}
