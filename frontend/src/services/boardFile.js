import { MAX_FILE_BYTES } from "../board/model/limits.js";
import { BOARD_TYPE, BOARD_VERSION, parseBoardDocument } from "../board/model/schema.js";

// The exported JSON file: everything needed to rebuild a board in another session. The shape is
// unchanged from earlier releases, so a file written here imports there and the other way round.
// `statsTemplates` (snapped-template payloads for art stats) is an optional
// extension field: older builds ignore it, and this build imports files without it.
const FILE_TYPE = BOARD_TYPE;
const FILE_VERSION = BOARD_VERSION;

export function createBoardFile({ arts, layout, ratio, statsTemplates }) {
  return JSON.stringify(
    {
      type: FILE_TYPE, version: FILE_VERSION, exportedAt: new Date().toISOString(), arts, layout, ratio,
      ...(Array.isArray(statsTemplates) && statsTemplates.length ? { statsTemplates } : {}),
    },
    null,
    2,
  );
}

const SNAP_ALGORITHMS_ALLOWED = new Set(["lab-v1", "wplace-v1"]);
const B64_CHARS = /^[A-Za-z0-9+/]*={0,2}$/;
// Must match snappedStore.geometryKeyOf (the identity a snapped record is filed under).
const geometryKeyOfArt = (a) => `${a.tx},${a.ty},${a.px},${a.py},${a.width},${a.height}`;

function sanitizeStatsEntry(raw, artByGeometry) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw.geometry;
  if (!g || typeof g !== "object") return null;
  if (![g.tx, g.ty, g.px, g.py, g.width, g.height].every(Number.isSafeInteger)) return null;
  const art = artByGeometry.get(geometryKeyOfArt(g));
  if (!art || g.width !== art.width || g.height !== art.height) return null;
  if (!Array.isArray(raw.palette) || raw.palette.length < 1 || raw.palette.length > 63) return null;
  if (!raw.palette.every((v) => Number.isSafeInteger(v) && v >= 0 && v <= 62)) return null;
  if (new Set(raw.palette).size !== raw.palette.length) return null;
  if (!Array.isArray(raw.needed) || raw.needed.length !== raw.palette.length) return null;
  if (!raw.needed.every((v) => Number.isSafeInteger(v) && v >= 0)) return null;
  if (!SNAP_ALGORITHMS_ALLOWED.has(raw.algorithm)) return null;
  if (typeof raw.paletteVersion !== "string" || !raw.paletteVersion || raw.paletteVersion.length > 64) return null;
  if (raw.encoding !== "gzip" && raw.encoding !== "raw") return null;
  if (typeof raw.indices !== "string" || raw.indices.length % 4 !== 0 || !B64_CHARS.test(raw.indices)) return null;
  // Bound encoded size before any decode work (raw indices are w*h bytes).
  if ((raw.indices.length / 4) * 3 > g.width * g.height * 1.05 + 65536) return null;
  const settings = {};
  if (raw.settings && typeof raw.settings === "object") {
    if (typeof raw.settings.colorMetric === "string") settings.colorMetric = raw.settings.colorMetric;
    if (typeof raw.settings.dithering === "boolean") settings.dithering = raw.settings.dithering;
    if (typeof raw.settings.useLegacyColors === "boolean") settings.useLegacyColors = raw.settings.useLegacyColors;
    if (typeof raw.settings.colorPaletteMode === "string") settings.colorPaletteMode = raw.settings.colorPaletteMode;
    if (Array.isArray(raw.settings.tagColorIdxs)) {
      settings.tagColorIdxs = raw.settings.tagColorIdxs.filter((v) => Number.isSafeInteger(v) && v >= 1 && v <= 63);
    }
  }
  return {
    geometry: { tx: g.tx, ty: g.ty, px: g.px, py: g.py, width: g.width, height: g.height },
    width: g.width,
    height: g.height,
    palette: [...raw.palette],
    needed: [...raw.needed],
    algorithm: raw.algorithm,
    paletteVersion: raw.paletteVersion,
    settings,
    encoding: raw.encoding,
    indices: raw.indices,
  };
}

function sanitizeStatsTemplates(raw, arts) {
  if (!Array.isArray(raw)) return [];
  const byGeometry = new Map((arts ?? []).map((a) => [geometryKeyOfArt(a), a]));
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    if (out.length >= (arts?.length ?? 0)) break;
    const clean = sanitizeStatsEntry(entry, byGeometry);
    if (!clean) continue;
    const key = geometryKeyOfArt(clean.geometry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

const FILE_MESSAGES = {
  "not-json": "This file is not valid JSON.",
  "too-deep": "This file is nested too deeply.",
  "bad-shape": "This doesn't look like a gridplace export.",
  "bad-type": "This doesn't look like a gridplace export.",
  "bad-version": "This backup was made by a version of gridplace this page doesn't understand.",
  "arts-not-array": "This doesn't look like a gridplace export.",
};

// Checks the text of an exported file and returns { arts, layout, ratio }. Throws an Error with a
// message the user can read if the file can't be used, so nothing is changed by a bad file.
export function parseBoardFile(text) {
  if (typeof text !== "string") throw new Error("This file is too large.");
  // MAX_FILE_BYTES is a byte cap, so the string is measured as UTF-8: a string of multi-byte
  // characters can look short in code units and still be three times that in bytes.
  if (new TextEncoder().encode(text).length > MAX_FILE_BYTES) throw new Error("This file is too large.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON.");
  }
  if (!data || data.type !== FILE_TYPE || !Array.isArray(data.arts)) {
    throw new Error("This doesn't look like a gridplace export.");
  }

  // The schema owns version checking, layout range checks and the board caps.
  const result = parseBoardDocument(data, { mode: "file" });
  if (!result.document) {
    const first = result.errors[0];
    throw new Error((first && FILE_MESSAGES[first.code]) || first?.message || "This file can't be used.");
  }
  return {
    arts: result.document.arts,
    layout: result.document.layout,
    ratio: result.document.ratio,
    statsTemplates: sanitizeStatsTemplates(data.statsTemplates, result.document.arts),
    // Non-fatal losses (a partly unreadable arrangement): the import still proceeds, but the
    // caller should say so rather than let the arrangement silently not carry over.
    warning: result.warnings?.[0]?.message ?? null,
  };
}

// Reads a File the user picked and returns what parseBoardFile does. The size is checked before the
// file is read, so a huge file never gets loaded into memory.
export async function readBoardFile(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error("This file is too large.");
  return parseBoardFile(await file.text());
}

// Hands `text` to the browser as a downloaded JSON file called `fileName`. The anchor has to be in
// the document for the click to count in every browser (Safari ignores a detached one), and it is
// removed again so a page full of exports leaves no nodes behind.
export function downloadJson(text, fileName) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
