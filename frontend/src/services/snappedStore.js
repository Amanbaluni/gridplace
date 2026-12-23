// Snapped template targets in IndexedDB (one record per art, raw palette
// indices). Local-only: templates never leave the browser and never travel in
// board backups. When IndexedDB is unavailable (private mode, quota, ancient
// browser) the store silently falls back to an in-memory Map for the session,
// and Stats simply re-prompts for the .wplace file next reload.

import { PALETTE_VERSION } from "../board/model/wplacePalette.js";
import { DEFAULT_SNAP_ALGORITHM } from "./snapAlgorithms.js";
import { subscribeWipe, wasBoardWipedAtStart } from "./persistence.js";

const SNAPPED_DB = "gridplace-art-stats";
const SNAPPED_STORE = "snapped";
const SNAPPED_CAP_BYTES = 64 * 1024 * 1024;

export const geometryKeyOf = (a) =>
  a ? `${a.tx},${a.ty},${a.px},${a.py},${a.width},${a.height}` : null;

export function isStaleRecord(record) {
  return !!record && (record.algorithm !== DEFAULT_SNAP_ALGORITHM || record.paletteVersion !== PALETTE_VERSION);
}

// --- storage backend: IndexedDB with an in-memory fallback -------------------

const memory = new Map();
let dbPromise = null;
let idbFailed = false;

function openDb() {
  if (idbFailed) return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(SNAPPED_DB, 1);
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore(SNAPPED_STORE, { keyPath: "key" });
          store.createIndex("geometry", "geometryKey", { unique: false });
        };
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
      const tx = db.transaction(SNAPPED_STORE, storeMode);
      const store = tx.objectStore(SNAPPED_STORE);
      let result;
      const done = (v) => { result = v; };
      run(store, done);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => { idbFailed = true; reject(tx.error); };
    });
  });
}

const idbGet = (key) => tx("readonly", (store, done) => { if (store) store.get(key).onsuccess = (e) => done(e.target.result ?? null); else done(memory.get(key) ?? null); });
const idbGetByGeometry = (geometryKey) => tx("readonly", (store, done) => {
  if (!store) { done([...memory.values()].find((r) => r.geometryKey === geometryKey) ?? null); return; }
  const req = store.index("geometry").get(geometryKey);
  req.onsuccess = () => done(req.result ?? null);
});
const idbPut = (record) => tx("readwrite", (store, done) => {
  if (store) { store.put(record); done(true); } else { memory.set(record.key, record); done(true); }
});
const idbDelete = (key) => tx("readwrite", (store, done) => {
  if (store) { store.delete(key); done(true); } else { memory.delete(key); done(true); }
});
const idbClear = () => tx("readwrite", (store, done) => {
  if (store) { store.clear(); done(true); } else { memory.clear(); done(true); }
});

async function safe(fn, fallback) {
  try {
    return await fn();
  } catch (err) {
    console.error("Snapped template store unavailable, using memory:", err);
    idbFailed = true;
    return fallback;
  }
}

// --- public API ---------------------------------------------------------------

export async function getSnapped(art) {
  if (!art) return null;
  const byId = await safe(() => idbGet(art._id), memory.get(art._id) ?? null);
  if (byId) return byId;
  // Backup restores can mint fresh ids; geometry is unique per board
  // (sameSpot), so adopt the record under the new key.
  const geometryKey = geometryKeyOf(art);
  const byGeometry = await safe(() => idbGetByGeometry(geometryKey), null);
  if (!byGeometry) return null;
  const adopted = { ...byGeometry, key: art._id };
  await safe(() => idbPut(adopted), null);
  await safe(() => idbDelete(byGeometry.key), null);
  return adopted;
}

export async function putSnapped(art, snapped) {
  const record = {
    key: art._id,
    geometry: { tx: art.tx, ty: art.ty, px: art.px, py: art.py, width: art.width, height: art.height },
    geometryKey: geometryKeyOf(art),
    width: art.width,
    height: art.height,
    indices: snapped.indices,
    palette: snapped.palette,
    needed: snapped.needed,
    algorithm: snapped.algorithm,
    paletteVersion: snapped.paletteVersion,
    settings: snapped.settings ?? {},
    createdAt: Date.now(),
    bytes: (snapped.indices?.byteLength ?? 0) + 4096,
  };
  const ok = await safe(() => idbPut(record), false);
  if (!ok && idbFailed) memory.set(record.key, record);
  return record;
}

async function clearSnapped() {
  memory.clear();
  await safe(() => idbClear(), false);
}

const recordBytes = (r) => r?.bytes ?? (r?.indices?.byteLength ?? 0) + 4096;
const metaOf = (r) => ({ key: r.key, geometryKey: r.geometryKey, createdAt: r.createdAt ?? 0, bytes: recordBytes(r) });

// Lightweight record index for pruning: walks an IndexedDB cursor so only one
// record is materialized at a time instead of loading every indices array.
async function collectMetas() {
  const db = await safe(() => openDb(), null);
  if (!db) return [...memory.values()].map(metaOf);
  return new Promise((resolve, reject) => {
    const metas = [];
    const tx = db.transaction(SNAPPED_STORE, "readonly");
    const req = tx.objectStore(SNAPPED_STORE).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        metas.push(metaOf(cursor.value));
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve(metas);
    tx.onerror = () => reject(tx.error);
  });
}

// Lazy cleanup: only when over the byte cap — drop records whose geometry is
// not on the current board first (oldest first), then oldest overall.
// Undoable art removal does NOT call this (records survive undo by design).
export async function pruneSnapped(arts) {
  const keep = new Set((arts ?? []).map(geometryKeyOf));
  const metas = await safe(() => collectMetas(), [...memory.values()].map(metaOf));
  let total = metas.reduce((n, r) => n + r.bytes, 0);
  if (total <= SNAPPED_CAP_BYTES) return;
  const sorted = [...metas].sort((a, b) => a.createdAt - b.createdAt);
  for (const record of [...sorted.filter((r) => !keep.has(r.geometryKey)), ...sorted]) {
    if (total <= SNAPPED_CAP_BYTES) break;
    await safe(() => idbDelete(record.key), null);
    memory.delete(record.key);
    total -= record.bytes;
  }
}

// Board wipe (expiry/quarantine/ErrorBoundary via persistence wipeSaved) also
// clears snapped templates. Registered once by BoardPage at startup.
// Undoable delete-all never reaches here.
let wipeHooked = false;
export function hookSnappedWipe() {
  if (wipeHooked) return;
  wipeHooked = true;
  subscribeWipe(() => { void clearSnapped(); });
  // The startup expiry wipe already fired before this lazy module loaded (and
  // subscribeWipe only notifies future wipes): clear now if it did.
  if (wasBoardWipedAtStart()) void clearSnapped();
}
