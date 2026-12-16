import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanRect, parseBoardDocument } from "../src/board/model/schema.js";
import { parseBoardFile } from "../src/services/boardFile.js";
import { locateArt } from "../src/board/model/location.js";
import { isValidArt } from "../src/utils/artValidation.js";
import {
  MAX_ART_SIDE,
  MAX_BOARD_ARTS,
  MAX_BOARD_PIXELS,
  MAX_FILE_ARTS,
  MAX_ID_LENGTH,
  MAX_LAYOUT_DEPTH,
  MAX_NAME_LENGTH,
} from "../src/board/model/limits.js";

let ok = 0;
const t = (name, fn) => {
  try { fn(); ok++; console.log("ok -", name); }
  catch (error) { console.error("FAIL -", name); throw error; }
};

const art = (i = 0, extra = {}) => ({
  _id: `a${i}`,
  name: `Art ${i}`,
  tx: i, ty: 0, px: 0, py: 0, width: 10, height: 10,
  ...extra,
});
const board = (arts, extra = {}) => ({ arts, layout: null, ratio: 1.6, ...extra });
const stored = (raw) => parseBoardDocument(raw, { mode: "stored" });
const file = (raw) => parseBoardDocument({ type: "gridplace-board", ...raw }, { mode: "file" });
const leaf = (id, x, y, w, h) => ({ id, a: 1, r: [x, y, w, h] });

t("a valid stored board parses", () => {
  const result = stored(JSON.stringify(board([art()])));
  assert.equal(result.document.arts.length, 1);
  assert.equal(result.excluded.length, 0);
  assert.equal(result.errors.length, 0);
});

t("corrupt JSON is a readable error, not a throw", () => {
  const result = stored("{not json");
  assert.equal(result.document, null);
  assert.equal(result.errors[0].code, "not-json");
});

t("truncated JSON is a readable error", () => {
  const result = stored('{"arts":[');
  assert.equal(result.document, null);
  assert.equal(result.errors[0].code, "not-json");
});

t("null, an array and a missing arts list are rejected", () => {
  for (const raw of [null, [], { layout: null }, "null"]) {
    assert.equal(stored(raw).document, null);
  }
});

t("a missing art field drops only that art", () => {
  const result = stored(board([art(0), { _id: "bad", name: "bad" }]));
  assert.equal(result.document.arts.length, 1);
  assert.equal(result.excluded[0].reason, "invalid");
});

t("non-integer coordinates are dropped from a stored board", () => {
  const result = stored(board([art(0), art(1, { tx: 1.5 })]));
  assert.equal(result.document.arts.length, 1);
  assert.equal(result.excluded[0].reason, "invalid");
});

t("zero and negative sizes are rejected", () => {
  for (const size of [0, -1]) {
    const result = stored(board([art(0, { width: size })]));
    assert.equal(result.document.arts.length, 0);
    assert.equal(result.excluded[0].reason, "invalid");
  }
});

t("non-finite art numbers are rejected", () => {
  for (const patch of [{ width: Infinity }, { height: NaN }, { tx: Infinity }, { py: -Infinity }]) {
    const result = stored(board([art(0), art(1, patch)]));
    assert.equal(result.document.arts.length, 1, JSON.stringify(patch));
    assert.equal(result.excluded.length, 1, JSON.stringify(patch));
  }
});

t("an over-long name is cut and an over-long id is dropped", () => {
  const named = stored(board([art(0, { name: "n".repeat(MAX_NAME_LENGTH + 50) })])).document.arts[0];
  assert.equal(named.name.length, MAX_NAME_LENGTH);
  const id = stored(board([art(0, { _id: "i".repeat(MAX_ID_LENGTH + 1) })]));
  assert.equal(id.document.arts.length, 0);
  assert.equal(id.excluded[0].reason, "invalid");
});

t("a duplicate id keeps the first and reports the later one", () => {
  const result = stored(board([art(0), art(0, { tx: 2 })]));
  assert.equal(result.document.arts.length, 1);
  assert.equal(result.excluded[0].reason, "duplicate-id");
});

t("a duplicate spot keeps the first and reports the later one", () => {
  const result = stored(board([art(0), art(1, { tx: 0 })]));
  assert.equal(result.document.arts.length, 1);
  assert.equal(result.excluded[0].reason, "duplicate-spot");
});

t("a valid layout survives; impossible layouts become null", () => {
  const good = { dir: "h", f: 0.5, a: leaf("a0", 0, 0, 0.5, 1), b: null };
  assert.deepEqual(stored(board([art()], { layout: good })).document.layout, good);

  const nan = { dir: "h", f: 0.5, a: { ...leaf("a0", 0, 0, 0.5, 1), r: [0, 0, NaN, 1] }, b: null };
  const outside = { dir: "h", f: 0.5, a: { ...leaf("a0", 0, 0, 0.5, 1), r: [0, 0, 1.2, 1] }, b: null };
  const wrong = { dir: "sideways", f: 0.5, a: null, b: null };
  const zeroSize = leaf("a0", 0, 0, 0, 1);
  for (const layout of [nan, outside, wrong, zeroSize, { foo: 1 }, "tree"]) {
    assert.equal(stored(board([art()], { layout })).document.layout, null);
  }
});

t("an excessively deep layout becomes null", () => {
  let node = leaf("deep", 0, 0, 1, 1);
  for (let i = 0; i < MAX_LAYOUT_DEPTH + 10; i++) node = { dir: "h", f: 0.5, a: null, b: node };
  assert.equal(stored(board([art()], { layout: node })).document.layout, null);
});

t("ratio 0, negative and Infinity become null", () => {
  for (const ratio of [0, -2, Infinity]) assert.equal(stored(board([art()], { ratio })).document.ratio, null);
});

t("the count boundary is respected", () => {
  const atLimit = Array.from({ length: MAX_BOARD_ARTS }, (_, i) => art(i));
  assert.equal(stored(board(atLimit)).document.arts.length, MAX_BOARD_ARTS);
  assert.equal(file(board(atLimit)).document.arts.length, MAX_BOARD_ARTS);

  const over = [...atLimit, art(MAX_BOARD_ARTS)];
  const storedOver = stored(board(over));
  assert.equal(storedOver.document.arts.length, MAX_BOARD_ARTS);
  assert.equal(storedOver.excluded.length, 1);
  assert.equal(storedOver.excluded[0].reason, "board-full");
  assert.equal(file({ type: "gridplace-board", arts: over }).document, null);
});

t("the pixel boundary is exact", () => {
  const big = (i, extra = {}) => ({
    _id: `p${i}`, name: `P${i}`, tx: i * 2, ty: 0, px: 0, py: 0, width: 2000, height: 2000, ...extra,
  });
  const arts = Array.from({ length: 10 }, (_, i) => big(i));
  assert.equal(arts.reduce((sum, a) => sum + a.width * a.height, 0), MAX_BOARD_PIXELS);
  const exact = stored(board(arts));
  assert.equal(exact.document.arts.length, 10);
  assert.equal(exact.excluded.length, 0);

  const oneMore = stored(board([...arts.slice(0, 9), big(9, { width: 2001 })]));
  assert.equal(oneMore.excluded[0].reason, "pixel-budget");

  const fileOver = file({ type: "gridplace-board", arts: [...arts.slice(0, 9), big(9, { width: 2001 })] });
  assert.equal(fileOver.document, null);
  assert.equal(fileOver.errors[0].code, "pixel-budget");
});

t("a backup that repeats one spot still counts every art's pixels", () => {
  // File mode keeps same-spot copies for the picker, but they are still arts the rest of the app
  // receives, so the memory boundary must count them: eleven 2000² arts on one spot are 44M px.
  const sameSpot = (i) => ({ _id: `s${i}`, name: `S${i}`, tx: 1, ty: 2, px: 3, py: 4, width: 2000, height: 2000 });
  const many = Array.from({ length: 11 }, (_, i) => sameSpot(i));
  const result = file({ type: "gridplace-board", arts: many });
  assert.equal(result.document, null);
  assert.equal(result.errors[0].code, "pixel-budget");

  // The same board from storage drops the repeats after the first, as before.
  const kept = stored(board(many));
  assert.equal(kept.document.arts.length, 1);
  assert.equal(kept.excluded.length, 10);
});

t("the side limit accepts the cap and drops one pixel over", () => {
  const edge = art(0, { width: MAX_ART_SIDE, height: 1 });
  assert.equal(stored(board([edge])).document.arts.length, 1);
  const over = art(0, { width: MAX_ART_SIDE + 1, height: 1 });
  assert.equal(stored(board([over])).excluded[0].reason, "too-large");
  assert.equal(file({ type: "gridplace-board", arts: [over] }).errors[0].message.includes(String(MAX_ART_SIDE)), true);
});

t("file versions: 1 and missing are accepted, 2 is refused", () => {
  assert.ok(file({ type: "gridplace-board", version: 1, arts: [art()] }).document);
  assert.ok(file({ type: "gridplace-board", arts: [art()] }).document);
  const newer = file({ type: "gridplace-board", version: 2, arts: [art()] });
  assert.equal(newer.document, null);
  assert.equal(newer.errors[0].code, "bad-version");
  assert.throws(() => parseBoardFile(JSON.stringify({ type: "gridplace-board", version: 2, arts: [art()] })), /version/i);
  // a saved board written by a newer version is quarantined rather than half-read
  assert.equal(stored(board([art()], { version: 2 })).errors[0].code, "bad-version");
});

t("a 500-art file is rejected with a readable message", () => {
  const many = Array.from({ length: 500 }, (_, i) => art(i));
  const result = file({ type: "gridplace-board", arts: many });
  assert.equal(result.document, null);
  assert.equal(result.errors[0].code, "too-many-arts");
  assert.match(result.errors[0].message, new RegExp(String(MAX_FILE_ARTS)));
});

t("a file over the byte limit is refused before parsing", () => {
  const huge = "x".repeat(20 * 1024 * 1024 + 1);
  assert.throws(() => parseBoardFile(huge), /too large/i);
});

t("the byte limit counts UTF-8 bytes, not code units", () => {
  // 7 M euro signs: 7 M code units (under the 20 M cap) but 21 M bytes (over it).
  const wide = "€".repeat(7 * 1024 * 1024);
  assert.ok(wide.length < 20 * 1024 * 1024);
  assert.throws(() => parseBoardFile(wide), /too large/i);
});

t("an invalid file layout is dropped rather than passed through", () => {
  const parsed = parseBoardFile(JSON.stringify({
    type: "gridplace-board", arts: [art()], ratio: 1.5, layout: { dir: "h", f: 2, a: null, b: null },
  }));
  assert.equal(parsed.layout, null);
  assert.equal(parsed.ratio, 1.5);
});

t("the shared fixture parses as a stored board and as a file", () => {
  const raw = readFileSync(new URL("./fixtures/board-2026-12-11.json", import.meta.url), "utf8");
  const s = stored(raw);
  assert.equal(s.document.arts.length, 32);
  assert.equal(s.excluded.length, 0);
  assert.ok(s.document.layout);
  const f = parseBoardFile(raw);
  assert.equal(f.arts.length, 32);
});

t("locateArt output always passes isValidArt", () => {
  const located = locateArt({ name: "t", bounds: { north: 28.6, south: 28.59, west: 77.4, east: 77.41 } });
  assert.ok(isValidArt({ ...located, _id: "located" }));
  assert.throws(() => locateArt({ name: "t", bounds: { north: 0, south: -0.0001, west: 179.99995, east: 180 } }), /invalid bounds/i);
  assert.throws(() => locateArt({ name: "t", bounds: { north: 85, south: -85, west: 10, east: 11 } }), /too large/i);
});

// --- H-02/M-06/M-07/S-07 (Batch A): layout salvage, rect sums, ratio band, budgets ---

const leafIds = (node, out = []) => {
  if (!node || typeof node !== "object") return out;
  if (node.id !== undefined) out.push(node.id);
  else { leafIds(node.a, out); leafIds(node.b, out); }
  return out;
};

t("cleanRect rejects rects extending outside the board, accepts exact-boundary ones", () => {
  assert.equal(cleanRect([0.9, 0.9, 0.5, 0.5]), null);
  assert.equal(cleanRect([0.5, 0, 0.5, 1]).length, 4);
  assert.equal(cleanRect([0, 0.5, 1, 0.5]).length, 4);
  assert.ok(cleanRect([0.1, 0.1, 0.8, 0.8]));
});

t("a bad leaf no longer discards the whole layout (salvage + warning)", () => {
  const layout = { dir: "h", f: 0.5, a: leaf("a0", 0, 0, 0.5, 1), b: leaf("a1", 0.5, 0, 0.5, 0) };
  const result = stored(board([art(0), art(1)], { layout }));
  assert.ok(result.document.layout);
  assert.deepEqual(leafIds(result.document.layout), ["a0"]);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, "layout-dropped");
});

t("leaves under a bad branch still salvage", () => {
  const layout = { dir: "sideways", f: 2, a: leaf("a0", 0, 0, 0.5, 1), b: leaf("a1", 0.5, 0, 0.5, 1) };
  const result = stored(board([art(0), art(1)], { layout }));
  assert.deepEqual(leafIds(result.document.layout).sort(), ["a0", "a1"]);
  assert.equal(result.warnings.length, 1);
});

t("duplicate and over-long layout leaf ids are dropped, siblings kept", () => {
  const layout = { dir: "h", f: 0.5, a: leaf("a0", 0, 0, 0.4, 1), b: { dir: "h", f: 0.5, a: leaf("a0", 0.4, 0, 0.3, 1), b: leaf("x".repeat(MAX_ID_LENGTH + 10), 0.7, 0, 0.3, 1) } };
  const result = stored(board([art(0)], { layout }));
  assert.deepEqual(leafIds(result.document.layout), ["a0"]);
  assert.equal(result.warnings.length, 1);
});

t("ratio is clamped to a sane band", () => {
  assert.equal(stored(board([art()], { ratio: 1e308 })).document.ratio, null);
  assert.equal(stored(board([art()], { ratio: 0.01 })).document.ratio, null);
  assert.equal(stored(board([art()], { ratio: 20 })).document.ratio, 20);
  assert.equal(stored(board([art()], { ratio: 0.05 })).document.ratio, 0.05);
});

t("a layout with vastly more nodes than arts is dropped whole, quickly", () => {
  let node = leaf("a0", 0, 0, 1, 1);
  for (let i = 0; i < 13; i++) node = { dir: "h", f: 0.5, a: node, b: node };
  const result = stored(board([art(0), art(1)], { layout: node }));
  assert.equal(result.document.layout, null);
  assert.equal(result.warnings.length, 1);
});

t("stored parsing stops after a bounded number of excluded arts", () => {
  const junk = Array.from({ length: 5000 }, () => ({ name: "junk" }));
  const result = stored(board([art(0), ...junk]));
  assert.equal(result.document.arts.length, 1);
  assert.ok(result.excluded.length <= 500, `excluded=${result.excluded.length}`);
});

t("file mode surfaces a layout warning; a clean file has none", () => {
  const bad = parseBoardFile(JSON.stringify({
    type: "gridplace-board", version: 1, arts: [art()], ratio: 1.5,
    layout: { dir: "h", f: 0.5, a: leaf("a0", 0, 0, 0, 1), b: null },
  }));
  assert.equal(bad.layout, null);
  assert.ok(typeof bad.warning === "string" && bad.warning.length > 0);
  const good = parseBoardFile(JSON.stringify({ type: "gridplace-board", version: 1, arts: [art()], ratio: 1.5, layout: null }));
  assert.equal(good.warning, null);
});

t("pathologically deep JSON text is refused readably, never a crash", () => {
  const deep = `{"type":"gridplace-board","version":1,"arts":[],"layout":${"{\"a\":".repeat(20000)}1${"}".repeat(20000)}}`;
  let message = null;
  try {
    const parsed = parseBoardFile(deep);
    assert.equal(parsed.layout, null);
    message = parsed.warning;
  } catch (error) {
    message = error.message;
  }
  assert.ok(typeof message === "string" && message.length > 0);
});

t("name truncation never splits a surrogate pair (L-13)", () => {
  const name = `${"a".repeat(99)}\u{1F600}${"tail"}`;
  const result = stored(board([art(0, { name })]));
  const kept = result.document.arts[0].name;
  assert.equal([...kept].length, MAX_NAME_LENGTH, "100 code points kept");
  assert.ok(kept.isWellFormed(), "no lone surrogates in the kept name");
  assert.ok(kept.endsWith("\u{1F600}"));
});

console.log(`\n${ok} schema tests passed`);
