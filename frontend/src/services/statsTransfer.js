// Snapped-template transfer inside board export files: encode IDB records to
// portable entries (gzip + base64 of the raw palette indices) for export, and
// decode/validate them back on import. The board file stays version 1 — the
// `statsTemplates` field is optional and old builds ignore it entirely.
//
// Entry validation happens twice: structurally in boardFile.parseBoardFile
// (types/ranges/geometry match, so a hostile file can't reach the decoder with
// nonsense), and here after decoding (exact byte length, needed-sum check).
// Invalid entries are dropped individually; a damaged template must never
// block importing the board itself.

import { getSnapped } from "./snappedStore.js";
import { TRANSPARENT_INDEX } from "../board/model/wplacePalette.js";

// --- base64 helpers (chunked, for multi-MB index buffers) --------------------

function bytesToBase64(bytes) {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// --- compression --------------------------------------------------------------

async function gzipBytes(bytes) {
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  void writer.write(bytes).then(() => writer.close());
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

async function gunzipBytes(bytes, expectedLength) {
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  void writer.write(bytes).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > expectedLength) throw new Error("template indices exceed expected size");
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

// --- export side ----------------------------------------------------------------

export async function encodeStatsEntry(record) {
  const indices = record.indices;
  let encoding = "raw";
  let payload = indices;
  if (typeof CompressionStream !== "undefined") {
    try {
      payload = await gzipBytes(indices);
      encoding = "gzip";
    } catch { /* fall through to raw below */ }
  }
  return {
    geometry: record.geometry,
    width: record.width,
    height: record.height,
    palette: [...record.palette],
    needed: [...record.needed],
    algorithm: record.algorithm,
    paletteVersion: record.paletteVersion,
    settings: record.settings ?? {},
    encoding,
    indices: bytesToBase64(payload),
  };
}

// Gathers encoded entries for every art that has a snapped record.
export async function collectStatsTemplates(arts) {
  const entries = [];
  for (const art of arts ?? []) {
    const record = await getSnapped(art);
    if (!record) continue;
    try {
      entries.push(await encodeStatsEntry(record));
    } catch (err) {
      console.error("Could not encode snapped template for export:", err);
    }
  }
  return entries;
}

// --- import side ------------------------------------------------------------------

// Decodes sanitized entries into snapped records keyed by their geometry.
// Entries that fail to decode or fail integrity checks are dropped.
export async function decodeStatsTemplates(entries) {
  const decoded = [];
  for (const entry of entries ?? []) {
    try {
      const expected = entry.width * entry.height;
      const payload = base64ToBytes(entry.indices);
      const indices = entry.encoding === "gzip" ? await gunzipBytes(payload, expected) : payload;
      if (indices.length !== expected) continue;
      const paletteSet = new Set(entry.palette);
      let nonTransparent = 0;
      let valid = true;
      for (let i = 0; i < indices.length; i++) {
        const v = indices[i];
        if (v === TRANSPARENT_INDEX) continue;
        nonTransparent++;
        if (!paletteSet.has(v)) { valid = false; break; }
      }
      if (!valid) continue;
      if (entry.needed.reduce((a, b) => a + b, 0) !== nonTransparent) continue;
      decoded.push({
        geometry: entry.geometry,
        snapped: {
          indices,
          palette: [...entry.palette],
          needed: new Uint32Array(entry.needed),
          algorithm: entry.algorithm,
          paletteVersion: entry.paletteVersion,
          settings: entry.settings ?? {},
        },
      });
    } catch (err) {
      console.error("Dropped undecodable snapped template from import:", err);
    }
  }
  return decoded;
}
