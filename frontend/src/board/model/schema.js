import { artPixels, sanitizeArt } from "../../utils/artValidation.js";
import {
  MAX_ART_SIDE,
  MAX_BOARD_ARTS,
  MAX_BOARD_PIXELS,
  MAX_ID_LENGTH,
  MAX_LAYOUT_DEPTH,
  MAX_NAME_LENGTH,
} from "./limits.js";

// The exported backup file's shape. Stored boards are the same document without `type`/`exportedAt`.
export const BOARD_TYPE = "gridplace-board";
export const BOARD_VERSION = 1;

// Why an art from a saved board was not loaded. The page shows these reasons in the "not loaded"
// list; the raw entry is kept so the user can download exactly what was dropped.
const DROP = {
  TOO_LARGE: "too-large",
  INVALID: "invalid",
  DUPLICATE_ID: "duplicate-id",
  DUPLICATE_SPOT: "duplicate-spot",
  BOARD_FULL: "board-full",
  PIXEL_BUDGET: "pixel-budget",
};

const DROP_DETAIL = {
  [DROP.TOO_LARGE]: `Larger than ${MAX_ART_SIDE}px on a side`,
  [DROP.INVALID]: "Damaged art",
  [DROP.DUPLICATE_ID]: "Repeats another art's id",
  [DROP.DUPLICATE_SPOT]: "Repeats another art's spot",
  [DROP.BOARD_FULL]: `The board holds at most ${MAX_BOARD_ARTS} arts`,
  [DROP.PIXEL_BUDGET]: "The board pixel limit was reached",
};

const fail = (code, message) => ({ document: null, excluded: [], errors: [{ code, message }] });
const artName = (raw) => (typeof raw?.name === "string" ? raw.name.slice(0, MAX_NAME_LENGTH) : "Untitled art");
const spotKey = (art) => `${art.tx},${art.ty},${art.px},${art.py},${art.width},${art.height}`;

// The one rule for a stored rect, shared with the layout engine's `parseTree`: inside 0..1 and a
// real size. Returns a clean copy, or null when the rect is impossible.
export function cleanRect(r) {
  if (!Array.isArray(r) || r.length !== 4) return null;
  if (!r.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return null;
  if (!(r[2] > 0 && r[3] > 0)) return null;
  return [...r];
}

// A stored layout is a chain of branches ({ dir, f, a, b }) ending in leaves ({ id, a, r }).
// Returns the value plus a flag, because `null` is a valid child.
function cleanLayout(node, depth) {
  if (depth > MAX_LAYOUT_DEPTH) return { ok: false };
  if (node === null) return { ok: true, value: null };
  if (typeof node !== "object" || Array.isArray(node)) return { ok: false };

  if (node.id !== undefined) {
    const { id, a } = node;
    if (typeof id !== "string" || !id) return { ok: false };
    const r = cleanRect(node.r);
    if (!r) return { ok: false };
    return { ok: true, value: { id, a: Number.isFinite(a) && a > 0 ? a : 1, r } };
  }

  const { dir, f } = node;
  if (dir !== "h" && dir !== "v") return { ok: false };
  if (!Number.isFinite(f) || f < 0 || f > 1) return { ok: false };
  const a = cleanLayout(node.a ?? null, depth + 1);
  const b = cleanLayout(node.b ?? null, depth + 1);
  if (!a.ok || !b.ok) return { ok: false };
  return { ok: true, value: { dir, f, a: a.value, b: b.value } };
}

function timestamp(value) {
  if (Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

// Reads a saved board or a backup file into a BoardDocument:
//   { arts, layout, ratio, rev, writerId, updatedAt }
//
// `mode` is "stored" for localStorage and "file" for an imported backup:
//   - stored data never throws and never fails as a whole for one bad art: bad or over-limit arts
//     are dropped and reported in `excluded`, so the rest of the board still loads.
//   - a file is all-or-nothing: the first problem becomes an error, so a partial import is never
//     silently applied.
//
// Returns { document, excluded, errors }. `document` is null only when the data is unusable as a
// whole. `errors` is always empty for valid data. Nothing here touches storage or the DOM.
export function parseBoardDocument(raw, { mode = "stored" } = {}) {
  const file = mode === "file";
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return fail("not-json", file ? "This file is not valid JSON." : "The saved board is not valid JSON.");
    }
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) return fail("bad-shape", "This doesn't look like a board.");
  if ((file || data.type !== undefined) && data.type !== BOARD_TYPE) {
    return fail("bad-type", "This doesn't look like a gridplace export.");
  }
  if (data.version !== undefined && data.version !== null && data.version !== BOARD_VERSION) {
    return fail("bad-version", "This backup was made by a version of gridplace this page doesn't understand.");
  }
  if (!Array.isArray(data.arts)) return fail("arts-not-array", "This doesn't look like a board.");
  if (file && data.arts.length > MAX_BOARD_ARTS) {
    return fail("too-many-arts", `This file has too many arts (the limit is ${MAX_BOARD_ARTS}).`);
  }

  const errors = [];
  const excluded = [];
  const arts = [];
  const ids = new Set();
  const spots = new Set();
  let pixels = 0;

  const drop = (rawArt, reason, name = artName(rawArt)) => excluded.push({
    name,
    reason,
    detail: DROP_DETAIL[reason],
    art: rawArt,
  });
  const invalid = (rawArt, reason, detail, name) => {
    if (file) errors.push({ code: "damaged-art", message: detail });
    else drop(rawArt, reason, name);
  };

  for (const rawArt of data.arts) {
    if (!rawArt || typeof rawArt !== "object") { invalid(rawArt, DROP.INVALID, "This file contains a damaged art."); continue; }

    // A side over the limit can't be sanitised, so it is checked first to say why it was dropped.
    if (Number.isFinite(rawArt.width) && rawArt.width > MAX_ART_SIDE
      || Number.isFinite(rawArt.height) && rawArt.height > MAX_ART_SIDE) {
      invalid(rawArt, DROP.TOO_LARGE, `This file contains an art larger than ${MAX_ART_SIDE}px.`);
      continue;
    }

    const art = sanitizeArt(rawArt);
    if (!art) { invalid(rawArt, DROP.INVALID, "This file contains a damaged art."); continue; }
    if (ids.has(art._id)) {
      if (file) errors.push({ code: "duplicate-id", message: "This file contains the same art twice." });
      else drop(rawArt, DROP.DUPLICATE_ID, art.name);
      continue;
    }
    // A backup keeps every entry so the picker can explain the duplicate; a stored board drops
    // later copies because they can never be shown as separate arts.
    if (!file && spots.has(spotKey(art))) {
      drop(rawArt, DROP.DUPLICATE_SPOT, art.name);
      continue;
    }
    if (arts.length >= MAX_BOARD_ARTS) {
      if (file) errors.push({ code: "too-many-arts", message: `This file has too many arts (the limit is ${MAX_BOARD_ARTS}).` });
      else drop(rawArt, DROP.BOARD_FULL, art.name);
      continue;
    }
    // The budget is a memory boundary, so every kept art counts, including the same-spot copies a
    // backup keeps for the picker: they are still arts the parser hands to the rest of the app.
    if (pixels + artPixels(art) > MAX_BOARD_PIXELS) {
      if (file) errors.push({ code: "pixel-budget", message: "This file has too many pixels to fit on a board." });
      else drop(rawArt, DROP.PIXEL_BUDGET, art.name);
      continue;
    }

    ids.add(art._id);
    spots.add(spotKey(art));
    pixels += artPixels(art);
    arts.push(art);
  }

  if (errors.length) return { document: null, excluded, errors };

  let layout = null;
  if (data.layout !== undefined && data.layout !== null) {
    const cleaned = cleanLayout(data.layout, 0);
    layout = cleaned.ok ? cleaned.value : null;   // an impossible layout is dropped, not fatal
  }

  return {
    document: {
      arts,
      layout,
      ratio: Number.isFinite(data.ratio) && data.ratio > 0 ? data.ratio : null,
      rev: Number.isInteger(data.rev) && data.rev >= 0 ? data.rev : 0,
      writerId: typeof data.writerId === "string" && data.writerId && data.writerId.length <= MAX_ID_LENGTH
        ? data.writerId
        : null,
      updatedAt: timestamp(data.updatedAt),
    },
    excluded,
    errors: [],
  };
}
