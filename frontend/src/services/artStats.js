// Art stats computation: fetch readable tiles for one art through the Worker
// bundle endpoint, then compare them pixel-by-pixel against the snapped
// target (indexedStore record) in the browser.
//
// This module and templateSnap.js are the only places getImageData is used:
// every canvas here is fed exclusively by Worker-proxied tile blobs (CORS-
// readable) or the decoded template image — never by tainted board tiles.
// See the carve-out in AGENTS.md / features/change-tracker.md.

import { TILE_SIZE } from "../board/model/limits.js";
import { TRANSPARENT_INDEX, buildRgbLookup } from "../board/model/wplacePalette.js";
import { STATS_ORIGIN } from "./artStatsConfig.js";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
const FETCH_TIMEOUT_MS = 15_000;
const UNKNOWN_LIVE = -1;

// --- bundle parsing (pure, Node-testable) ------------------------------------

export function parseTileBundle(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 4) throw new Error("Tile bundle is truncated.");
  const manifestLen = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  const manifestEnd = 4 + manifestLen;
  if (manifestEnd > bytes.length) throw new Error("Tile bundle manifest is truncated.");
  const manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(4, manifestEnd)));
  if (manifest?.v !== 1 || !Array.isArray(manifest.tiles)) throw new Error("Tile bundle manifest is invalid.");
  const tiles = [];
  let at = manifestEnd;
  for (const entry of manifest.tiles) {
    const slice = bytes.subarray(at, at + entry.bytes);
    if (slice.length !== entry.bytes) throw new Error("Tile bundle body is truncated.");
    const isPng = PNG_SIGNATURE.every((b, i) => slice[i] === b);
    if (!isPng) throw new Error(`Tile ${entry.tx}/${entry.ty} is not a PNG.`);
    tiles.push({ tx: entry.tx, ty: entry.ty, bytes: slice });
    at += entry.bytes;
  }
  return tiles;
}

// The fingerprint embedded in a bundle's manifest (see worker bundle.js), or
// null for bundles minted before manifests carried one.
function bundleEtagOf(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 4) return null;
  const manifestLen = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  if (4 + manifestLen > bytes.length) return null;
  try {
    const manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + manifestLen)));
    return typeof manifest?.etag === "string" ? manifest.etag : null;
  } catch {
    return null;
  }
}

// --- aggregation core (pure; Node tests drive addCrop with synthetic RGBA) ---

export function createAggregator({ width, height, indices, palette, needed, rgbLookup = buildRgbLookup(), collectIndices = false }) {
  const posOf = new Map(palette.map((id, i) => [id, i]));
  const done = new Uint32Array(palette.length);
  const incorrectByColor = new Uint32Array(palette.length);
  const unpaintedByColor = new Uint32Array(palette.length);
  // Optional snapshot of the live picture as palette indices (255 transparent, 254 off-palette),
  // for the change tracker's cross-session baseline (services/baselines.js). One byte per pixel.
  const liveIndices = collectIndices ? new Uint8Array(width * height).fill(TRANSPARENT_INDEX) : null;
  let completed = 0;
  let incorrect = 0;
  let unpainted = 0;
  let targetPixels = 0;

  function addCrop(artX, artY, cropW, cropH, data) {
    for (let y = 0; y < cropH; y++) {
      let p = y * cropW * 4;
      let at = (artY + y) * width + artX;
      for (let x = 0; x < cropW; x++, at++, p += 4) {
        const alpha = data[p + 3];
        const liveIdx = alpha < 16 ? TRANSPARENT_INDEX : (rgbLookup.get((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]) ?? 254);
        if (liveIndices) liveIndices[at] = liveIdx;
        const t = indices[at];
        if (t === TRANSPARENT_INDEX) continue;
        targetPixels++;
        const pos = posOf.get(t);
        if (alpha < 16) {
          unpainted++;
          if (pos !== undefined) unpaintedByColor[pos]++;
          continue;
        }
        const live = liveIdx === 254 ? UNKNOWN_LIVE : liveIdx;
        if (live === t) {
          completed++;
          if (pos !== undefined) done[pos]++;
        } else {
          incorrect++;
          if (pos !== undefined) incorrectByColor[pos]++;
        }
      }
    }
  }

  function result() {
    return {
      width,
      height,
      targetPixels,
      completed,
      incorrect,
      unpainted,
      percent: targetPixels ? (completed / targetPixels) * 100 : 0,
      perColor: palette.map((id, i) => ({
        id,
        needed: needed?.[i] ?? 0,
        done: done[i],
        incorrect: incorrectByColor[i],
        unpainted: unpaintedByColor[i],
        remaining: (needed?.[i] ?? 0) - done[i],
      })),
      ...(liveIndices ? { indices: liveIndices } : {}),
    };
  }

  return { addCrop, result };
}

// --- browser driver ------------------------------------------------------------

function timeoutSignal(signal, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onAbort = () => controller.abort();
  signal?.addEventListener?.("abort", onAbort, { once: true });
  const cleanup = () => {
    clearTimeout(timer);
    signal?.removeEventListener?.("abort", onAbort);
  };
  return { signal: controller.signal, cleanup };
}

const unquoteEtag = (value) => (value ? value.replace(/^W\//, "").replaceAll('"', "") : null);

// Fetches one art's tile bundle, optionally conditioned on the fingerprint
// stored with its last summary: a 304 answer proves the tiles are unchanged
// since that summary, so no bundle body moves (see worker handleArt).
// Returns { tiles, etag } on 200, or { notModified: true, etag } on 304.
export async function fetchArtBundle(art, { signal, manual = false, etag = null } = {}) {
  if (STATS_ORIGIN === null) throw new Error("Stats tile service is not configured in this build.");
  const ox = art.tx * TILE_SIZE + art.px;
  const oy = art.ty * TILE_SIZE + art.py;
  const path = `/art/${ox}/${oy}/${art.width}/${art.height}`;
  // Conditionality rides the query string (?since=<etag>): a custom
  // If-None-Match request header would preflight, and the response ETag
  // header is not readable cross-origin without an expose grant. The
  // fingerprint itself travels inside the bundle manifest (bundleEtagOf).
  const query = new URLSearchParams();
  if (manual) query.set("_", String(Date.now()));
  if (etag) query.set("since", etag);
  const qs = query.toString();
  const url = `${STATS_ORIGIN}${path}${qs ? `?${qs}` : ""}`;
  const { signal: merged, cleanup } = timeoutSignal(signal, FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: merged,
      credentials: "omit",
      cache: manual ? "no-store" : "default",
    });
    if (res.status === 304) return { notModified: true, etag: etag ?? null };
    if (!res.ok) throw new Error(`Stats tile request failed (${res.status}).`);
    const buffer = await res.arrayBuffer();
    return { tiles: parseTileBundle(buffer), etag: bundleEtagOf(buffer) ?? unquoteEtag(res.headers.get("etag")) };
  } finally {
    cleanup();
  }
}

// Full check for one art against its snapped record. Tile crops are decoded
// and released one at a time, so peak transient memory is one tile
// intersection (~4 MB), never the whole art as live pixels.
export async function computeArtStats(art, record, { signal, manual = false, onProgress, tiles: prefetchedTiles, etag: prefetchedEtag, collectIndices = false } = {}) {
  const bundle = prefetchedTiles ? { tiles: prefetchedTiles, etag: prefetchedEtag ?? null } : await fetchArtBundle(art, { signal, manual });
  const tiles = bundle.tiles;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const aggregator = createAggregator({
    width: art.width,
    height: art.height,
    indices: record.indices,
    palette: record.palette,
    needed: record.needed,
    collectIndices,
  });
  const ox = art.tx * TILE_SIZE + art.px;
  const oy = art.ty * TILE_SIZE + art.py;
  const scratch = document.createElement("canvas");
  const ctx = scratch.getContext("2d", { willReadFrequently: true });

  for (let i = 0; i < tiles.length; i++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const { tx, ty, bytes } = tiles[i];
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    try {
      const gx = tx * TILE_SIZE;
      const gy = ty * TILE_SIZE;
      const x0 = Math.max(ox, gx);
      const y0 = Math.max(oy, gy);
      const x1 = Math.min(ox + art.width, gx + TILE_SIZE);
      const y1 = Math.min(oy + art.height, gy + TILE_SIZE);
      if (x1 <= x0 || y1 <= y0) continue;
      scratch.width = x1 - x0;
      scratch.height = y1 - y0;
      ctx.clearRect(0, 0, scratch.width, scratch.height);
      ctx.drawImage(bitmap, x0 - gx, y0 - gy, scratch.width, scratch.height, 0, 0, scratch.width, scratch.height);
      const { data } = ctx.getImageData(0, 0, scratch.width, scratch.height);
      aggregator.addCrop(x0 - ox, y0 - oy, scratch.width, scratch.height, data);
    } finally {
      bitmap.close?.();
    }
    onProgress?.(i + 1, tiles.length);
  }
  const stats = aggregator.result();
  const expectedTarget = (record.needed ?? []).reduce((a, b) => a + b, 0);
  if (expectedTarget > 0 && stats.targetPixels !== expectedTarget) {
    throw new Error("Incomplete tile bundle for this art.");
  }
  // The fingerprint of the exact tile versions counted — persisted with the
  // summary so later polls can prove "unchanged" with a conditional request.
  stats.bundleEtag = bundle.etag ?? null;
  return stats;
}
