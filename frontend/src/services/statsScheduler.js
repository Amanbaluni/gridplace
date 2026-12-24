// Background stats scheduler: keeps every art's persisted summary current without
// a panel ever being opened, and derives the numeric "changed" state from Worker
// tile fingerprints. The blend change tracker cannot report booleans (tainted
// canvases — see utils/changeTracker.js), so change detection lives here:
//
// - Hash polls: tracked arts are fingerprinted in batches (one Worker
//   invocation per ≤40 tile HEADs, see worker/src/bundle.js). An ETag equal to
//   the one stored with the art's summary proves the tiles are unchanged —
//   no bundle downloads, nothing computes. A differring ETag marks the art
//   changed and queues a compute.
// - Computes: sequential, priority-ordered (manual > select > poll > import),
//   one at a time. Each fetches the bundle conditionally on the stored ETag
//   (304 = already current), aggregates against the snapped template, writes
//   the summary (statsSummary.js) including the bundle's own ETag, and notifies
//   the registered onComputed callback (activity log / refresh toast).
// - Template capture (the old panel's Choose-file flow) lives here too, so the
//   inspector slot only ever renders states: summary, counting, needs-template,
//   stale, error.
//
// Guards carried over from the old panel hook: polling/computes pause while the
// tab is hidden, the browser is offline, or Save-Data is on. Aborts are per-art
// and fire when the art leaves the board. Pure module state + subscription like
// statsSummary.js; safe to import in Node (no DOM access at module scope).

import { TILE_SIZE } from "../board/model/limits.js";
import { locateArt } from "../board/model/location.js";
import { computeArtStats, fetchArtBundle } from "./artStats.js";
import { STATS_ORIGIN } from "./artStatsConfig.js";
import { captureSnappedTemplate } from "./captureSnap.js";
import { snapSourceFromText } from "./snapSource.js";
import { getSnapped, isStaleRecord } from "./snappedStore.js";
import { summaryFor, writeSummary } from "./statsSummary.js";
import { putBaseline } from "./baselines.js";

const WORKER_CONTRACT_VERSION = 3; // must match worker/src/index.js /health (dev twin too)
const ETAG_FORMAT_PREFIX = "v3:"; // fingerprint format version (must match bundle.js compositeEtag)
const TICK_MS = 15_000; // scheduler wake cadence (due checks only)
const MIN_INTERVAL_MS = 3 * 60_000; // per-art minimum between hash polls / triggered computes
const MAX_HASH_TILES = 40; // mirrors the Worker's per-invocation tile cap
const FETCH_TIMEOUT_MS = 15_000;

// Priority lanes: lower runs first.
const RANK = { manual: 0, select: 1, poll: 2, import: 3 };

let artsById = new Map();
let trackedIds = new Set();
let observedEtag = new Map(); // artId -> bundle fingerprint last seen (poll or compute)
let firstBaselineEtag = new Map(); // artId -> first observed fingerprint while no summary exists
let lastPollAt = new Map();
let pollInFlight = false; // single-flight: ticks must not overlap a slow multi-chunk poll
const pollFailures = new Map(); // artId -> consecutive poll failures (drives backoff)
let lastComputeAt = new Map();
const running = new Map(); // artId -> { controller, reason, promise }
const pending = new Map(); // artId -> { art, reason, forceStale, seq, resolve }
const retryTimers = new Map(); // artId -> timeout id (throttled poll retry)
const progressById = new Map();
const errorsById = new Map();
const needsTemplateById = new Map(); // artId -> { stale: boolean }
let seq = 0;
let onComputed = null;
let started = false;
let workerStale = false;      // deployed Worker doesn't speak this client's contract version
let workerCheckStarted = false;

const listeners = new Set();
function freshSnapshot() {
  return {
    changedIds: new Set(),
    computingIds: new Set(),
    progress: new Map(progressById),
    errors: new Map(errorsById),
    needsTemplate: new Map(needsTemplateById),
    workerStale,
  };
}
let snapshot = freshSnapshot();

function storedEtag(art) {
  return summaryFor(art)?.bundleEtag ?? null;
}

function isLegacyEtag(etag) {
  return !!etag && !etag.startsWith(ETAG_FORMAT_PREFIX);
}

function baselineEtag(art) {
  const stored = storedEtag(art);
  // Legacy fingerprint format (pre-v3 bare hashes): adopt the observed fingerprint as the
  // baseline so a format migration doesn't mark every tracked art changed. The poll loop
  // still enqueues a quiet refresh compute, which rewrites the summary with a v3 etag.
  if (stored && isLegacyEtag(stored)) {
    return observedEtag.get(art._id) ?? firstBaselineEtag.get(art._id) ?? stored;
  }
  return stored ?? firstBaselineEtag.get(art._id) ?? null;
}

function isChanged(art) {
  const base = baselineEtag(art);
  const cur = observedEtag.get(art._id);
  return !!base && !!cur && base !== cur;
}

function sameMembers(a, b) {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function emit() {
  const next = freshSnapshot();
  for (const id of running.keys()) next.computingIds.add(id);
  for (const art of artsById.values()) if (isChanged(art)) next.changedIds.add(art._id);
  // Keep set identities stable when contents are unchanged: Board is memoised
  // on changedIds, and a fresh Set per poll emit would re-render the board
  // (and break the no-render-during-drag invariant) on every tick.
  if (sameMembers(snapshot.changedIds, next.changedIds)) next.changedIds = snapshot.changedIds;
  if (sameMembers(snapshot.computingIds, next.computingIds)) next.computingIds = snapshot.computingIds;
  snapshot = next;
  listeners.forEach((fn) => fn());
}

export function subscribeStatsScheduler(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getStatsSchedulerSnapshot() {
  return snapshot;
}

// Registers the completion callback (BoardPage activity log + manual-refresh
// toast). Called with (art, result, reason, notModified); result is the fresh
// summary data, or the existing summary when the conditional fetch proved the
// tiles unchanged.
export function configureStatsScheduler(fn) {
  onComputed = fn;
}

export function setSchedulerArts(arts) {
  const next = new Map((arts ?? []).map((a) => [a._id, a]));
  let cancelledAny = false;
  for (const id of [...artsById.keys()]) {
    if (!next.has(id)) { cancelArt(id); cancelledAny = true; }
  }
  artsById = next;
  if (cancelledAny) emit();
}

export function setSchedulerTracked(ids) {
  trackedIds = ids instanceof Set ? ids : new Set(ids ?? []);
}

function cancelArt(id) {
  running.get(id)?.controller.abort();
  const queued = pending.get(id);
  if (queued) { pending.delete(id); queued.resolve(null); }
  const timer = retryTimers.get(id);
  if (timer) { clearTimeout(timer); retryTimers.delete(id); }
  observedEtag.delete(id);
  firstBaselineEtag.delete(id);
  lastPollAt.delete(id);
  pollFailures.delete(id);
  lastComputeAt.delete(id);
  progressById.delete(id);
  errorsById.delete(id);
  needsTemplateById.delete(id);
}

function canRunBackground() {
  if (typeof document !== "undefined" && document.hidden) return false;
  if (typeof navigator !== "undefined" && (navigator.onLine === false || navigator.connection?.saveData)) return false;
  return true;
}

function tilesFor(art) {
  const ox = art.tx * TILE_SIZE + art.px;
  const oy = art.ty * TILE_SIZE + art.py;
  const cols = Math.floor((ox + art.width - 1) / TILE_SIZE) - Math.floor(ox / TILE_SIZE) + 1;
  const rows = Math.floor((oy + art.height - 1) / TILE_SIZE) - Math.floor(oy / TILE_SIZE) + 1;
  return cols * rows;
}

async function fetchHashes(arts) {
  const rects = arts.map((art) => {
    const ox = art.tx * TILE_SIZE + art.px;
    const oy = art.ty * TILE_SIZE + art.py;
    return `${ox},${oy},${art.width},${art.height}`;
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${STATS_ORIGIN}/hashes?r=${encodeURIComponent(rects.join(";"))}`, {
      signal: controller.signal,
      credentials: "omit",
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Stats hash request failed (${res.status}).`);
    const body = await res.json();
    if (!Array.isArray(body?.etags) || body.etags.length !== arts.length) throw new Error("Stats hash response is invalid.");
    return body.etags;
  } finally {
    clearTimeout(timer);
  }
}

function observeEtag(art, etag) {
  if (!etag) return;
  if (!baselineEtag(art) && !observedEtag.has(art._id)) firstBaselineEtag.set(art._id, etag);
  observedEtag.set(art._id, etag);
}

async function pollDueArts() {
  if (pollInFlight || !STATS_ORIGIN || !canRunBackground()) return;
  pollInFlight = true;
  try {
    await pollDueArtsInner();
  } finally {
    pollInFlight = false;
  }
}

async function pollDueArtsInner() {
  if (!STATS_ORIGIN || !canRunBackground()) return;
  const now = Date.now();
  const due = [];
  for (const id of trackedIds) {
    const art = artsById.get(id);
    if (!art || running.has(id)) continue;
    // Consecutive failures back off exponentially (×2 per failure, capped ×8), so a
    // Worker that is down or not yet deployed is retried ever more slowly, not hammered.
    const interval = MIN_INTERVAL_MS * 2 ** Math.min(pollFailures.get(id) ?? 0, 3);
    if (now - (lastPollAt.get(id) ?? 0) < interval) continue;
    due.push(art);
  }
  if (!due.length) return;
  // Chunk by the Worker's per-invocation tile cap; sequential chunks spread load.
  const chunks = [];
  let chunk = [], chunkTiles = 0;
  for (const art of due) {
    const n = tilesFor(art);
    if (chunk.length && chunkTiles + n > MAX_HASH_TILES) { chunks.push(chunk); chunk = []; chunkTiles = 0; }
    chunk.push(art); chunkTiles += n;
  }
  if (chunk.length) chunks.push(chunk);
  for (const group of chunks) {
    if (!canRunBackground()) return;
    let etags;
    try {
      etags = await fetchHashes(group);
    } catch {
      // Stamp the failure and move on: later chunks still poll this tick, and this
      // group backs off instead of being retried at full rate by every tick.
      const atFail = Date.now();
      group.forEach((art) => {
        lastPollAt.set(art._id, atFail);
        pollFailures.set(art._id, Math.min((pollFailures.get(art._id) ?? 0) + 1, 3));
      });
      continue;
    }
    const at = Date.now();
    group.forEach((art, i) => {
      lastPollAt.set(art._id, at);
      pollFailures.delete(art._id);
      observeEtag(art, etags[i]);
      const legacy = storedEtag(art);
      if (isChanged(art) || (legacy && isLegacyEtag(legacy) && etags[i] && etags[i] !== legacy)) {
        enqueueCompute(art, { reason: "poll" });
      }
    });
    emit();
  }
}

function enqueueCompute(art, { reason = "poll", forceStale = false } = {}) {
  const id = art._id;
  const existingRun = running.get(id);
  if (existingRun) return existingRun.promise;
  const queued = pending.get(id);
  if (queued) {
    if (RANK[reason] < RANK[queued.reason]) queued.reason = reason;
    queued.forceStale = queued.forceStale || forceStale;
    queued.art = art;
    return queued.promise;
  }
  if (reason === "poll" && Date.now() - (lastComputeAt.get(id) ?? 0) < MIN_INTERVAL_MS) {
    // Throttled: retry once eligible instead of stacking computes.
    if (!retryTimers.has(id)) {
      const wait = Math.max(1_000, lastComputeAt.get(id) + MIN_INTERVAL_MS - Date.now());
      retryTimers.set(id, setTimeout(() => {
        retryTimers.delete(id);
        const current = artsById.get(id);
        if (current) enqueueCompute(current, { reason: "poll" });
      }, wait));
    }
    // The art is changed (hash differs) even though its compute is deferred.
    emit();
    return Promise.resolve(null);
  }
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  pending.set(id, { art, reason, forceStale, seq: seq++, resolve, promise });
  pump();
  return promise;
}

function pump() {
  if (running.size) return;
  let best = null;
  for (const entry of pending.values()) {
    if (!best || RANK[entry.reason] < RANK[best.reason] || (RANK[entry.reason] === RANK[best.reason] && entry.seq < best.seq)) best = entry;
  }
  if (!best) return;
  pending.delete(best.art._id);
  void runCompute(best);
}

async function runCompute(entry) {
  const { art, reason, forceStale } = entry;
  const id = art._id;
  const controller = new AbortController();
  let resolveRun;
  const promise = new Promise((res) => { resolveRun = res; });
  running.set(id, { controller, reason, promise });
  errorsById.delete(id);
  emit();
  const finish = (value) => {
    running.delete(id);
    progressById.delete(id);
    emit();
    entry.resolve(value);
    resolveRun(value);
    pump();
  };
  try {
    const record = await getSnapped(art);
    if (controller.signal.aborted) return finish(null);
    if (!record) {
      needsTemplateById.set(id, { stale: false });
      emit();
      return finish(null);
    }
    if (isStaleRecord(record) && !forceStale) {
      needsTemplateById.set(id, { stale: true });
      emit();
      return finish(null);
    }
    needsTemplateById.delete(id);
    const summary = summaryFor(art);
    const fetched = await fetchArtBundle(art, {
      signal: controller.signal,
      manual: reason === "manual",
      etag: summary?.bundleEtag ?? null,
    });
    if (controller.signal.aborted) return finish(null);
    if (fetched.notModified) {
      observeEtag(art, fetched.etag);
      lastComputeAt.set(id, Date.now());
      emit();
      onComputed?.(art, summary, reason, true);
      return finish({ notModified: true });
    }
    const result = await computeArtStats(art, record, {
      signal: controller.signal,
      tiles: fetched.tiles,
      etag: fetched.etag,
      collectIndices: true,
      onProgress: (done, total) => {
        progressById.set(id, { done, total });
        emit();
      },
    });
    if (controller.signal.aborted) return finish(null);
    writeSummary(art, result);
    // Cross-session pixel baseline for the change tracker (services/baselines.js):
    // refreshed on every successful compute, so on reopen the tracker seeds from the
    // picture as of the last compute before the site closed. Fire-and-forget.
    if (result.indices) void putBaseline(art, result.indices).catch(() => {});
    observedEtag.set(id, result.bundleEtag);
    firstBaselineEtag.delete(id);
    lastComputeAt.set(id, Date.now());
    emit();
    onComputed?.(art, result, reason, false);
    return finish(result);
  } catch (err) {
    if (!controller.signal.aborted) {
      console.error("Art stats failed:", err);
      errorsById.set(id, err?.message || "Stats could not be loaded.");
      emit();
    }
    return finish(null);
  }
}

// The inspector's always-current entry: compute only when there is no summary,
// the stored fingerprint is missing, or the pixels changed since it was written.
export function ensureStats(art) {
  if (!art) return Promise.resolve(null);
  const summary = summaryFor(art);
  if (summary?.bundleEtag) {
    const cur = observedEtag.get(art._id);
    if (cur === summary.bundleEtag) return Promise.resolve(null);
  }
  return enqueueCompute(art, { reason: "select" });
}

// Manual Refresh: always revalidates (conditional fetch — a 304 proves the
// displayed numbers are already current).
export function forceStats(art) {
  if (!art) return Promise.resolve(null);
  return enqueueCompute(art, { reason: "manual" });
}

// Post-import backfill: summaries for freshly snapped arts, lowest priority.
export function enqueueImportStats(art) {
  if (!art) return Promise.resolve(null);
  return enqueueCompute(art, { reason: "import" });
}

// Computes with a stale-algorithm template record anyway (inspector prompt).
export function useStaleStats(art) {
  if (!art) return Promise.resolve(null);
  return enqueueCompute(art, { reason: "select", forceStale: true });
}

// The old panel's Choose-file flow: validates the template is for this art's
// spot/size, snaps it, then computes. Errors land in the errors map (the
// inspector slot renders them) and the returned promise resolves null.
export async function captureTemplateForArt(art, file) {
  if (!art || !file) return null;
  try {
    const text = await file.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("That file is not a valid .wplace template."); }
    let located;
    try { located = locateArt(parsed); } catch (err) { throw new Error(err.message || "That file is not a valid .wplace template."); }
    const sameSpot =
      located.tx === art.tx && located.ty === art.ty && located.px === art.px && located.py === art.py &&
      located.width === art.width && located.height === art.height;
    if (!sameSpot) throw new Error("That template is for a different place or size than this art.");
    const source = snapSourceFromText(text);
    if (!source) throw new Error("That file has no template image.");
    await captureSnappedTemplate(art, source, {
      onProgress: (done, total) => {
        progressById.set(art._id, { done, total, phase: "snapping" });
        emit();
      },
    });
    progressById.delete(art._id);
    // The art may have left the board (or moved) while the capture ran: don't enqueue
    // work for a gone art, and compute against the board's current copy of it.
    const current = artsById.get(art._id);
    if (!current) return null;
    needsTemplateById.delete(art._id);
    errorsById.delete(art._id);
    emit();
    const result = enqueueCompute(current, { reason: "select" });
    // A compute already running for this art holds the OLD template's promise: queue a
    // follow-up against the new record once it settles, or the new template never counts.
    const runningNow = running.get(art._id);
    if (runningNow) {
      runningNow.promise.then(() => {
        if (artsById.has(art._id)) return enqueueCompute(artsById.get(art._id), { reason: "select" });
        return null;
      }).catch(() => {});
    }
    return result;
  } catch (err) {
    console.error("Template capture failed:", err);
    errorsById.set(art._id, err?.message || "The template could not be read.");
    progressById.delete(art._id);
    emit();
    return null;
  }
}

// Contract handshake: proves the deployed Worker speaks this client's protocol before
// trusting silence from it. A response was received but the version is wrong/absent
// (old Worker deployed) => stale. A network failure says nothing (offline etc.) and
// leaves the previous state alone. While stale, ticks re-check so a mid-session deploy
// clears the notice without a reload.
async function checkWorkerContract() {
  if (!STATS_ORIGIN || workerCheckStarted) return;
  workerCheckStarted = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch(`${STATS_ORIGIN}/health`, { signal: controller.signal, credentials: "omit", cache: "no-store" });
    } catch {
      return; // no response: offline/proxy down — not evidence of a stale Worker
    }
    let version = null;
    try { version = (await res.json())?.version ?? null; } catch { version = null; }
    const stale = !res.ok || version !== WORKER_CONTRACT_VERSION;
    if (stale !== workerStale) {
      workerStale = stale;
      emit();
    }
  } finally {
    clearTimeout(timer);
    workerCheckStarted = false;
  }
}

export function startStatsScheduler() {
  if (started) return;
  started = true;
  void checkWorkerContract();
  const tick = () => {
    if (workerStale) void checkWorkerContract();
    void pollDueArts();
  };
  tick();
  setInterval(tick, TICK_MS);
}
