// Cross-session pixel baselines for the change tracker: one palette-index snapshot per
// art geometry, captured by the stats scheduler on every successful compute (the only
// readable pixel source — board canvases are tainted and can never be read back, see
// utils/changeTracker.js). On open, the tracker seeds its baseline canvas from the
// stored snapshot, so marks show changes since the last compute before the site closed;
// the hourly rotation re-seeds from the latest snapshot, giving the rolling last-hour
// window. One byte per pixel (255 transparent, 254 off-palette).
//
// Storage mirrors snappedStore: IndexedDB with an in-memory fallback, wiped with the
// board (expiry/quarantine/reset), pruned oldest-first past a byte cap.

import { PALETTE_CURRENT, TRANSPARENT_INDEX } from "../board/model/wplacePalette.js";
import { geometryKeyOf } from "./snappedStore.js";
import { subscribeWipe, wasBoardWipedAtStart } from "./persistence.js";

const DB_NAME = "gridplace-art-baselines";
const STORE = "snapshots";
const CAP_BYTES = 64 * 1024 * 1024;
const UNKNOWN_INDEX = 254;

const memory = new Map();
let dbPromise = null;
let idbFailed = false;

function openDb() {
  if (idbFailed) return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: "key" }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { idbFailed = true; resolve(null); };
      } catch {
        idbFailed = true;
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function tx(storeMode, run) {
  return openDb().then((db) => {
    if (!db) {
      let result;
      run(null, (v) => { result = v; });
      return result;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, storeMode);
      const store = tx.objectStore(STORE);
      let result;
      run(store, (v) => { result = v; });
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => { idbFailed = true; reject(tx.error); };
    });
  });
}

async function prune() {
  try {
    const all = await tx("readonly", (store, done) => {
      if (!store) { done([...memory.values()]); return; }
      const out = [];
      const req = store.getAll();
      req.onsuccess = () => done(req.result ?? []);
      req.onerror = () => done([]);
    });
    let total = (all ?? []).reduce((n, r) => n + (r.bytes ?? 0), 0);
    if (total <= CAP_BYTES) return;
    const oldestFirst = [...all].sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0));
    for (const rec of oldestFirst) {
      if (total <= CAP_BYTES) break;
      await tx("readwrite", (store, done) => {
        if (store) store.delete(rec.key);
        memory.delete(rec.key);
        done(null);
      }).catch(() => {});
      total -= rec.bytes ?? 0;
    }
  } catch { /* pruning is best-effort */ }
}

export async function putBaseline(art, indices, takenAt = Date.now()) {
  const key = geometryKeyOf(art);
  if (!key || !indices) return;
  const record = { key, indices, takenAt, width: art.width, height: art.height, bytes: indices.byteLength };
  try {
    await tx("readwrite", (store, done) => {
      if (store) store.put(record);
      else memory.set(key, record);
      done(null);
    });
  } catch {
    memory.set(key, record);
  }
  await prune();
}

export async function getBaseline(art) {
  const key = geometryKeyOf(art);
  if (!key) return null;
  try {
    const record = await tx("readonly", (store, done) => {
      if (store) store.get(key).onsuccess = (e) => done(e.target.result ?? null);
      else done(memory.get(key) ?? null);
    });
    // A snapshot only ever seeds the exact geometry it was taken at (the key already
    // encodes it; the size check is belt-and-braces against a stale record shape).
    if (!record || record.width !== art.width || record.height !== art.height) return null;
    return record;
  } catch {
    return null;
  }
}

export async function clearBaselines() {
  memory.clear();
  try {
    await tx("readwrite", (store, done) => {
      if (store) store.clear();
      done(null);
    });
  } catch { /* memory fallback already cleared */ }
}

// Rebuilds the baseline canvas (palette RGB per index) the tracker diffs against.
// Off-palette pixels (254) reconstruct black — vanishingly rare on wplace tiles,
// which are palette-exact by construction.
export function baselineCanvas(record) {
  const canvas = document.createElement("canvas");
  canvas.width = record.width;
  canvas.height = record.height;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(record.width, record.height);
  const { indices } = record;
  for (let i = 0; i < record.width * record.height; i++) {
    const idx = indices[i];
    const o = i * 4;
    if (idx === TRANSPARENT_INDEX) continue; // stays transparent black
    const rgb = idx === UNKNOWN_INDEX ? null : PALETTE_CURRENT[idx];
    if (rgb) {
      img.data[o] = rgb[0];
      img.data[o + 1] = rgb[1];
      img.data[o + 2] = rgb[2];
      img.data[o + 3] = 255;
    } else {
      img.data[o + 3] = 255; // off-palette: opaque black sentinel
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// Wipe with the board, like snapped templates. Registered at module load: this module
// is only imported lazily (scheduler compute path / tracker seeding), and the startup
// expiry wipe may already have fired — wasBoardWipedAtStart covers that ordering.
let wipeHooked = false;
export function hookBaselineWipe() {
  if (wipeHooked) return;
  wipeHooked = true;
  subscribeWipe(() => { void clearBaselines(); });
  if (wasBoardWipedAtStart()) void clearBaselines();
}
hookBaselineWipe();
