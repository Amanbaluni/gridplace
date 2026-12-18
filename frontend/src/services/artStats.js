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

// --- aggregation core (pure; Node tests drive addCrop with synthetic RGBA) ---

export function createAggregator({ width, height, indices, palette, needed, rgbLookup = buildRgbLookup() }) {
  const posOf = new Map(palette.map((id, i) => [id, i]));
  const done = new Uint32Array(palette.length);
  const incorrectByColor = new Uint32Array(palette.length);
  const unpaintedByColor = new Uint32Array(palette.length);
  let completed = 0;
  let incorrect = 0;
  let unpainted = 0;
  let targetPixels = 0;

  function addCrop(artX, artY, cropW, cropH, data) {
    for (let y = 0; y < cropH; y++) {
      let p = y * cropW * 4;
      let at = (artY + y) * width + artX;
      for (let x = 0; x < cropW; x++, at++, p += 4) {
        const t = indices[at];
        if (t === TRANSPARENT_INDEX) continue;
        targetPixels++;
        const pos = posOf.get(t);
        if (data[p + 3] < 16) {
          unpainted++;
          if (pos !== undefined) unpaintedByColor[pos]++;
          continue;
        }
        const live = rgbLookup.get((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]) ?? UNKNOWN_LIVE;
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

export async function fetchArtTiles(art, { signal, manual = false } = {}) {
  if (STATS_ORIGIN === null) throw new Error("Stats tile service is not configured in this build.");
  const ox = art.tx * TILE_SIZE + art.px;
  const oy = art.ty * TILE_SIZE + art.py;
  const path = `/art/${ox}/${oy}/${art.width}/${art.height}`;
  const url = `${STATS_ORIGIN}${path}${manual ? `?_=${Date.now()}` : ""}`;
  const { signal: merged, cleanup } = timeoutSignal(signal, FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: merged,
      credentials: "omit",
      cache: manual ? "no-store" : "default",
    });
    if (!res.ok) throw new Error(`Stats tile request failed (${res.status}).`);
    return parseTileBundle(await res.arrayBuffer());
  } finally {
    cleanup();
  }
}

// Full check for one art against its snapped record. Tile crops are decoded
// and released one at a time, so peak transient memory is one tile
// intersection (~4 MB), never the whole art as live pixels.
export async function computeArtStats(art, record, { signal, manual = false, onProgress } = {}) {
  const tiles = await fetchArtTiles(art, { signal, manual });
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const aggregator = createAggregator({
    width: art.width,
    height: art.height,
    indices: record.indices,
    palette: record.palette,
    needed: record.needed,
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
  return stats;
}
