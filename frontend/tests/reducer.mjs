import assert from "node:assert/strict";
import {
  addToBoard,
  applyLayoutChange,
  buildBoard,
  clearBoard,
  coverage,
  removeArtFromBoard,
  sameBoard,
  tidyBoard,
} from "../src/board/state/boardReducer.js";
import { computeRects, parseTree } from "../src/utils/layout.js";
import { MAX_BOARD_ARTS } from "../src/board/model/limits.js";

// The reducer is the last line of defence for R6: commands are planned against a document that may
// already be stale by the time they commit, so every cap and every merge is re-checked here against
// the document it is given, not against the snapshot the caller planned with.

let ok = 0;
const t = (name, fn) => {
  try { fn(); ok++; console.log("ok -", name); }
  catch (error) { console.error("FAIL -", name); throw error; }
};

const art = (i, extra = {}) => ({
  _id: `a${i}`, name: `Art ${i}`, tx: i, ty: 0, px: 0, py: 0, width: 10, height: 10, ...extra,
});
const boardOf = (arts, ratio = 1.6) => buildBoard({ arts, layout: null, ratio }, ratio);

t("adding arts stops at the board's count limit", () => {
  const arts = Array.from({ length: MAX_BOARD_ARTS - 1 }, (_, i) => art(i));
  const next = addToBoard(boardOf(arts), [art(MAX_BOARD_ARTS - 1), art(MAX_BOARD_ARTS)]);
  assert.equal(next.arts.length, MAX_BOARD_ARTS);
});

t("adding arts stops at the pixel limit", () => {
  // 4M pixels an art: ten fill the 40M budget exactly, so the eleventh is refused
  const big = (i) => art(i, { width: 2000, height: 2000 });
  const arts = Array.from({ length: 10 }, (_, i) => big(i));
  const next = addToBoard(boardOf(arts), [big(10)]);
  assert.equal(next.arts.length, 10);
});

t("an art over the side limit is never committed", () => {
  const next = addToBoard(boardOf([]), [art(0, { width: 5000, height: 10 })]);
  assert.equal(next.arts.length, 0);
});

t("a duplicate spot is refused even when the caller planned against an older board", () => {
  const next = addToBoard(boardOf([art(0)]), [art(1, { tx: 0 })]);
  assert.equal(next.arts.length, 1);
});

t("a layout commit keeps an art another tab added while the drag was in progress", () => {
  const a = art(0);
  const b = art(5);
  const before = boardOf([a]);            // the document the drag started from
  const current = { ...before, arts: [a, b] };   // the document when the drag is released
  // the tree the user dragged was built when only `a` existed
  const shown = before.home;
  const next = applyLayoutChange(current, shown, current.homeRatio);
  assert.equal(next.arts.length, 2);
  assert.ok(computeRects(next.home).has(b._id), "the new art keeps a place in the layout");
});

t("removing an art drops it from the layout but keeps the rest", () => {
  const next = removeArtFromBoard(boardOf([art(0), art(1)]), "a0");
  assert.equal(next.arts.length, 1);
  assert.ok(!computeRects(next.home).has("a0"));
});

t("clearBoard empties the arts and the layout, and is a no-op once empty", () => {
  const full = boardOf([art(0), art(1)]);
  const next = clearBoard(full);
  assert.equal(next.arts.length, 0);
  assert.equal(next.home, null);
  assert.equal(clearBoard(next), next);
});

t("tidyBoard packs every art at the shape it was asked for", () => {
  const board = boardOf([art(0), art(1), art(2)]);
  const next = tidyBoard(board, 0.7);
  assert.equal(next.homeRatio, 0.7);
  assert.deepEqual([...computeRects(next.home).keys()].sort(), ["a0", "a1", "a2"]);
  assert.ok(coverage(next.home) > 0);
});

t("a saved layout with no leaves is rebuilt from the arts", () => {
  // A branch whose children are both null carries no rectangle at all: the only sane result is a
  // fresh pack, not an empty board.
  const layout = { dir: "h", f: 0.5, a: null, b: null };
  const board = buildBoard({ arts: [art(0), art(1)], layout, ratio: 1.6 }, 1.6);
  assert.deepEqual([...computeRects(board.home).keys()].sort(), ["a0", "a1"]);
});

t("coverage measures the fraction of the board the layout fills", () => {
  assert.equal(coverage(null), 0);
  const full = parseTree({ id: "a0", a: 1, r: [0, 0, 1, 1] });
  assert.equal(coverage(full), 1);
  const quarter = parseTree({ id: "a0", a: 1, r: [0, 0, 0.5, 0.5] });
  assert.equal(coverage(quarter), 0.25);
});

t("sameBoard compares rectangles, not the shape of the tree", () => {
  const leaf = (id, r) => ({ id, a: 1, r });
  const board = boardOf([art(0), art(1)]);
  const first = { ...board, home: parseTree({ dir: "h", f: 0.5, a: leaf("a0", [0, 0, 0.5, 1]), b: leaf("a1", [0.5, 0, 0.5, 1]) }) };
  const reversed = { ...board, home: parseTree({ dir: "v", f: 0.5, a: leaf("a1", [0.5, 0, 0.5, 1]), b: leaf("a0", [0, 0, 0.5, 1]) }) };
  const moved = { ...board, home: parseTree({ dir: "h", f: 0.5, a: leaf("a0", [0, 0, 0.4, 1]), b: leaf("a1", [0.5, 0, 0.5, 1]) }) };
  assert.equal(sameBoard(first, reversed), true);
  assert.equal(sameBoard(first, moved), false);
  assert.equal(sameBoard(first, null), false);
});

console.log(`\n${ok} reducer tests passed`);
