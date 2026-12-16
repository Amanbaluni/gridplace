import { artPixels, sanitizeArt, truncateByCodePoints } from "../../utils/artValidation.js";
import {
  MAX_ART_SIDE,
  MAX_BOARD_ARTS,
  MAX_BOARD_PIXELS,
  MAX_BOARD_RATIO,
  MAX_ID_LENGTH,
  MAX_LAYOUT_DEPTH,
  MAX_NAME_LENGTH,
  MIN_BOARD_RATIO,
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

// Exported for the persistence layer, which restores kept excluded entries from storage: the
// reason/detail wording has exactly one home here.
export const DROP_REASONS = Object.freeze(Object.values(DROP));
export const DROP_DETAIL = {
  [DROP.TOO_LARGE]: `Larger than ${MAX_ART_SIDE}px on a side`,
  [DROP.INVALID]: "Damaged art",
  [DROP.DUPLICATE_ID]: "Repeats another art's id",
  [DROP.DUPLICATE_SPOT]: "Repeats another art's spot",
  [DROP.BOARD_FULL]: `The board holds at most ${MAX_BOARD_ARTS} arts`,
  [DROP.PIXEL_BUDGET]: "The board pixel limit was reached",
};

const fail = (code, message) => ({ document: null, excluded: [], errors: [{ code, message }], warnings: [] });

// Stored boards are this device's own writing, but a damaged one must not make the parser (or the
// excluded-arts list the page renders) unbounded: after this many dropped arts the rest of a
// stored board is left unread. File mode needs no such bound — it rejects oversized lists whole.
const MAX_STORED_EXCLUDED = 500;
const artName = (raw) => (typeof raw?.name === "string" ? truncateByCodePoints(raw.name, MAX_NAME_LENGTH) : "Untitled art");
const spotKey = (art) => `${art.tx},${art.ty},${art.px},${art.py},${art.width},${art.height}`;

// The one rule for a stored rect, shared with the layout engine's `parseTree`: inside 0..1, a
// real size, and actually contained in the board (x+w and y+h within it). Returns a clean copy, or
// null when the rect is impossible. The containment tolerance only absorbs float round-trip noise
// from refit/unrefit (measured ~1e-16); anything beyond it is genuinely outside.
export function cleanRect(r) {
  if (!Array.isArray(r) || r.length !== 4) return null;
  if (!r.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return null;
  if (!(r[2] > 0 && r[3] > 0)) return null;
  if (r[0] + r[2] > 1 + 1e-9 || r[1] + r[3] > 1 + 1e-9) return null;
  return [...r];
}

// A stored layout is a chain of branches ({ dir, f, a, b }) ending in leaves ({ id, a, r }).
// Salvage, mirroring the layout engine's `parseTree`: a bad leaf or branch drops only itself
// (a branch with one surviving child collapses to that child; a branch whose very shape is bad
// is repaired around its surviving children), so one corrupt node can never discard the whole
// arrangement. `dropped` reports whether anything was lost, for the caller's warning. The node
// budget bounds the work on a hostile tree: exhausting it marks the whole layout unusable rather
// than returning a partial walk, and every later call short-circuits.
function cleanLayout(node, depth, budget, seen) {
  if (budget.exceeded) return { value: null, dropped: true };
  if (--budget.remaining < 0) { budget.exceeded = true; return { value: null, dropped: true }; }
  if (depth > MAX_LAYOUT_DEPTH) return { value: null, dropped: true };
  if (node === null) return { value: null, dropped: false };
  if (typeof node !== "object" || Array.isArray(node)) return { value: null, dropped: true };

  if (node.id !== undefined) {
    const { id, a } = node;
    if (typeof id !== "string" || !id || id.length > MAX_ID_LENGTH || seen.has(id)) return { value: null, dropped: true };
    const r = cleanRect(node.r);
    if (!r) return { value: null, dropped: true };
    seen.add(id);
    return { value: { id, a: Number.isFinite(a) && a > 0 ? a : 1, r }, dropped: false };
  }

  const { dir, f } = node;
  const valid = (dir === "h" || dir === "v") && Number.isFinite(f) && f >= 0 && f <= 1;
  const a = cleanLayout(node.a ?? null, depth + 1, budget, seen);
  const b = cleanLayout(node.b ?? null, depth + 1, budget, seen);
  const dropped = a.dropped || b.dropped || !valid;
  if (a.value && b.value) return { value: { dir: valid ? dir : "h", f: valid ? f : 0.5, a: a.value, b: b.value }, dropped };
  if (a.value && !b.dropped) return { value: { dir: valid ? dir : "h", f: valid ? f : 0.5, a: a.value, b: null }, dropped };
  if (b.value && !a.dropped) return { value: { dir: valid ? dir : "h", f: valid ? f : 0.5, a: null, b: b.value }, dropped };
  if (a.value) return { value: a.value, dropped: true };
  if (b.value) return { value: b.value, dropped: true };
  return { value: null, dropped };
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
// Returns { document, excluded, errors, warnings }. `document` is null only when the data is
// unusable as a whole. `errors` is always empty for valid data; `warnings` carries non-fatal
// losses the caller may want to mention (a partly unreadable layout). Nothing here touches
// storage or the DOM.
export function parseBoardDocument(raw, { mode = "stored" } = {}) {
  const file = mode === "file";
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      // Some engines refuse pathologically nested JSON with a RangeError instead of a SyntaxError;
      // the data may be well-formed, just deeper than the parser's stack. Say so plainly.
      if (error instanceof RangeError) {
        return fail("too-deep", file ? "This file is nested too deeply." : "The saved board is nested too deeply.");
      }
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
    if (!file && excluded.length >= MAX_STORED_EXCLUDED) break;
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

  if (errors.length) return { document: null, excluded, errors, warnings: [] };

  const warnings = [];
  let layout = null;
  if (data.layout !== undefined && data.layout !== null) {
    // A real layout has at most one node per art per branch level (2n-1 for n arts); the budget
    // leaves generous headroom over that while bounding hostile trees. Exhausting it drops the
    // layout whole — a partial walk of a tree that size would salvage nothing meaningful anyway.
    const budget = { remaining: 4 * arts.length + 64, exceeded: false };
    const cleaned = cleanLayout(data.layout, 0, budget, new Set());
    if (budget.exceeded) {
      warnings.push({ code: "layout-dropped", message: "The saved arrangement couldn't be read; its arts will be arranged automatically." });
    } else {
      layout = cleaned.value;
      if (cleaned.dropped) {
        warnings.push({ code: "layout-dropped", message: "Part of the saved arrangement couldn't be read; affected arts will be re-arranged automatically." });
      }
    }
  }

  return {
    document: {
      arts,
      layout,
      ratio: Number.isFinite(data.ratio) && data.ratio >= MIN_BOARD_RATIO && data.ratio <= MAX_BOARD_RATIO ? data.ratio : null,
      rev: Number.isInteger(data.rev) && data.rev >= 0 ? data.rev : 0,
      writerId: typeof data.writerId === "string" && data.writerId && data.writerId.length <= MAX_ID_LENGTH
        ? data.writerId
        : null,
      updatedAt: timestamp(data.updatedAt),
    },
    excluded,
    errors: [],
    warnings,
  };
}
