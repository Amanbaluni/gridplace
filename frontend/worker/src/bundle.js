// Tile-bundle assembly for the stats proxy: fetch the tiles intersecting one art
// rect from wplace's backend and concatenate them behind a small JSON manifest.
// No decoding anywhere — CPU stays near zero, which is what makes the Workers
// Free 10 ms CPU budget a non-issue. Shared by the Worker (src/index.js) and the
// Vite dev middleware (vite.config.js) so dev and production speak identical wire
// format. The app-side parser lives in frontend/src/services/artStats.js.

import { validateArtRect } from "./validate.js";

export const TILE_SEASON = "s0"; // pinned against tileService.TILE_URL by tests/stats.mjs
export const TILE_HOST = "https://backend.wplace.live";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const TILE_PX = 1000; // wplace tiles are always 1000×1000 (pinned TILE_SIZE in limits.js)
const MAX_TILE_BYTES = 2 * 1024 * 1024; // generous ceiling over real tiles (~100KB)
const FETCH_TIMEOUT_MS = 10_000;

// 1x1 fully transparent PNG, substituted for upstream 404 tiles so the client
// treats the crop as unpainted instead of failing the whole check.
const TRANSPARENT_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

export function transparentPngBytes() {
  return Uint8Array.from(atob(TRANSPARENT_PNG_B64), (c) => c.charCodeAt(0));
}

export function isPng(bytes) {
  return bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

// IHDR width/height (bytes 16-23, big-endian) must be the real tile size: anything else is
// either a bot-challenge/error page with a PNG-ish prefix or a decode bomb for the client.
function hasTileDims(bytes) {
  if (bytes.length < 24) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(16) === TILE_PX && view.getUint32(20) === TILE_PX;
}

export class UpstreamError extends Error {
  constructor(message) {
    super(message);
    this.name = "UpstreamError";
  }
}

const tileUrl = (tx, ty) => `${TILE_HOST}/files/${TILE_SEASON}/tiles/${tx}/${ty}.png`;

// The part of a tile's fingerprint one upstream response contributes: its ETag
// (content-derived upstream, so identical pixels => identical part), falling
// back to Last-Modified, plus Content-Length as a cross-check. A missing
// fingerprint is an upstream error, never a constant: "" would freeze the
// composite forever (permanent false-304). A 404 tile is the transparent
// substitute, always.
function etagPart(res) {
  if (res.status === 404) return "404";
  const base = res.headers?.get?.("etag") || res.headers?.get?.("last-modified");
  if (!base) throw new UpstreamError("upstream tile response has no fingerprint headers");
  return `${base}|${res.headers?.get?.("content-length") ?? ""}`;
}

// Upstream fetch options: bounded time, no redirect following (a redirecting
// tile host is not a tile host — fail closed into a 502).
function upstreamFetch(fetchImpl, url, init = {}) {
  return fetchImpl(url, {
    ...init,
    headers: { Accept: "image/png", "User-Agent": "GridplaceStatsProxy/1.0", ...(init.headers ?? {}) },
    // "manual", not "error": workerd throws on redirect:"error". A manual 3xx lands
    // outside res.ok in both callers and becomes an UpstreamError (502) there.
    redirect: "manual",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

// Reads a tile body with a hard byte ceiling (declared length checked first, then
// the streamed total — a lying/absent Content-Length cannot smuggle a giant body).
async function readTileBody(res, tx, ty) {
  const declared = Number(res.headers?.get?.("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_TILE_BYTES) {
    throw new UpstreamError(`tile ${tx}/${ty} upstream body too large (${declared} bytes)`);
  }
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_TILE_BYTES) {
          await reader.cancel().catch(() => {});
          throw new UpstreamError(`tile ${tx}/${ty} upstream body too large (> ${MAX_TILE_BYTES} bytes)`);
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err instanceof UpstreamError) throw err;
      throw new UpstreamError(`tile ${tx}/${ty} body read failed: ${err.message}`);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_TILE_BYTES) {
    throw new UpstreamError(`tile ${tx}/${ty} upstream body too large (${bytes.length} bytes)`);
  }
  return bytes;
}

// Fetches one tile PNG record (bytes + fingerprint part). Upstream 404 → the
// transparent substitute. Any other non-200, a non-PNG content type, or a bad
// signature (e.g. a bot-challenge HTML page) is an UpstreamError — challenge
// bytes must never enter a bundle.
async function fetchTileRecord(fetchImpl, tx, ty) {
  let res;
  try {
    res = await upstreamFetch(fetchImpl, tileUrl(tx, ty));
  } catch (err) {
    throw new UpstreamError(`tile fetch failed for ${tx}/${ty}: ${err.message}`);
  }
  if (res.status === 404) return { bytes: transparentPngBytes(), part: "404" };
  if (!res.ok) throw new UpstreamError(`tile ${tx}/${ty} upstream status ${res.status}`);
  const type = res.headers?.get?.("content-type") ?? "";
  if (type && !type.includes("image/png")) {
    throw new UpstreamError(`tile ${tx}/${ty} upstream content-type ${type}`);
  }
  const bytes = await readTileBody(res, tx, ty);
  if (!isPng(bytes) || !hasTileDims(bytes)) {
    throw new UpstreamError(`tile ${tx}/${ty} upstream body is not a ${TILE_PX}x${TILE_PX} PNG`);
  }
  return { bytes, part: etagPart(res) };
}

export async function fetchTilePng(fetchImpl, tx, ty) {
  return (await fetchTileRecord(fetchImpl, tx, ty)).bytes;
}

// HEADs one tile for its fingerprint part only — no body moves. Same upstream
// failure contract as the GET path.
export async function fetchTileEtag(fetchImpl, tx, ty) {
  let res;
  try {
    res = await upstreamFetch(fetchImpl, tileUrl(tx, ty), { method: "HEAD" });
  } catch (err) {
    throw new UpstreamError(`tile fetch failed for ${tx}/${ty}: ${err.message}`);
  }
  if (res.status === 404) return "404";
  if (!res.ok) throw new UpstreamError(`tile ${tx}/${ty} upstream status ${res.status}`);
  return etagPart(res);
}

// Composite change fingerprint for a set of `tx,ty:part` strings. SHA-256 via
// Web Crypto (Worker and Node ≥19 both provide it); FNV-1a fallback keeps the
// function total if subtle is somehow absent — either way the value only has
// to be stable for identical inputs and differ when any part differs.
// The `v3:` prefix versions the fingerprint FORMAT: stored summaries from before
// this version hold bare hashes, and the client recognizes those as legacy and
// migrates them silently (adopt + refresh) instead of flagging every tracked art
// as changed on the first poll after a format change. Bump the prefix (and the
// /health contract version in index.js + the client's WORKER_CONTRACT_VERSION)
// whenever the part derivation changes.
export async function compositeEtag(parts) {
  const text = parts.join("\n");
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return `v3:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `v3:fnv:${(hash >>> 0).toString(16)}`;
}

// At most 6 upstream fetches in flight (also the Workers simultaneous-connections
// limit), preserving input order.
async function mapBatched(items, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function pump() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, pump));
  return out;
}

function assembleBundle(tiles, records, etag) {
  // The etag rides in the manifest (not just a response header): cross-origin
  // fetch cannot read arbitrary response headers without an expose grant, but
  // the body is always readable — and conditional polls pass it back as ?since=.
  const manifest = JSON.stringify({
    v: 1,
    etag,
    tiles: tiles.map((t, i) => ({ tx: t.tx, ty: t.ty, bytes: records[i].bytes.length })),
  });
  const manifestBytes = new TextEncoder().encode(manifest);
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, manifestBytes.length);
  const total = head.length + manifestBytes.length + records.reduce((n, r) => n + r.bytes.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  out.set(head, at); at += head.length;
  out.set(manifestBytes, at); at += manifestBytes.length;
  for (const record of records) { out.set(record.bytes, at); at += record.bytes.length; }
  return out;
}

// Builds the wire bundle for a validated rect: 4-byte BE manifest length +
// UTF-8 JSON {v:1, tiles:[{tx,ty,bytes}]} + concatenated PNG bodies in order.
export async function buildTileBundle(rect, fetchImpl = fetch) {
  return (await buildTileBundleWithEtag(rect, fetchImpl)).bundle;
}

// As buildTileBundle, plus the composite fingerprint of exactly the tile
// versions that went into the bundle (from the GET responses' own headers —
// no extra upstream calls). Callers store it as the art's known-change stamp.
export async function buildTileBundleWithEtag(rect, fetchImpl = fetch) {
  const checked = validateArtRect(rect.originX, rect.originY, rect.width, rect.height);
  if (!checked) throw new UpstreamError("invalid art rect");
  const records = await mapBatched(checked.tiles, (t) => fetchTileRecord(fetchImpl, t.tx, t.ty));
  const etag = await compositeEtag(checked.tiles.map((t, i) => `${t.tx},${t.ty}:${records[i].part}`));
  return { bundle: assembleBundle(checked.tiles, records, etag), etag };
}

// Fingerprints for many validated rects in one call: HEADs every tile (across
// all rects, still ≤6 in flight) and composites per rect. The caller caps the
// total tile count to its subrequest budget; results align with `rects`.
export async function computeArtEtags(rects, fetchImpl = fetch) {
  const tasks = [];
  rects.forEach((rect, rectIndex) => {
    for (const t of rect.tiles) tasks.push({ rectIndex, tx: t.tx, ty: t.ty });
  });
  const parts = await mapBatched(tasks, (task) => fetchTileEtag(fetchImpl, task.tx, task.ty));
  const perRect = rects.map(() => []);
  tasks.forEach((task, i) => perRect[task.rectIndex].push(`${task.tx},${task.ty}:${parts[i]}`));
  return Promise.all(perRect.map((list) => compositeEtag(list)));
}
