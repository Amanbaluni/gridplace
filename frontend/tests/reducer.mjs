import assert from "node:assert/strict";
import {
  addToBoard,
  applyLayoutChange,
  buildBoard,
  clearBoard,
  coverage,
  createArtId,
  planBoardAdditions,
  removeArtFromBoard,
  sameBoard,
  tidyBoard,
} from "../src/board/state/boardReducer.js";
import { computeRects } from "../src/board/model/layout/trees.js";
import { parseTree } from "../src/board/model/layout/refit.js";
import { MAX_BOARD_ARTS, MAX_ID_LENGTH } from "../src/board/model/limits.js";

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

t("a duplicate _id is refused even at a different spot, so no art vanishes from the layout", () => {
  const board = boardOf([art(0)]);
  const next = addToBoard(board, [art(1, { _id: "a0" })]);
  assert.equal(next.arts.length, 1);
  assert.equal(computeRects(next.home).size, 1);
  // Duplicates within the batch itself are refused too (restore/reuse-ids path).
  const batch = addToBoard(boardOf([]), [art(5), art(6, { _id: "a5" })]);
  assert.equal(batch.arts.length, 1);
  assert.equal(computeRects(batch.home).size, 1);
  // An over-long caller id never reaches the board (isValidArt), and fresh ids stay unique.
  const longId = addToBoard(boardOf([]), [art(7, { _id: "x".repeat(MAX_ID_LENGTH + 1) })]);
  assert.equal(longId.arts.length, 0);
});

t("createArtId retries until the id is not taken", () => {
  const realNow = Date.now, realRandom = Math.random;
  try {
    Date.now = () => 1700000000000;
    let seq = [0.5], i = 0;
    Math.random = () => seq[i++ % seq.length];
    const first = createArtId();
    seq = [0.5, 0.5, 0.25]; i = 0;
    const second = createArtId(new Set([first]));
    assert.notEqual(second, first);
    assert.ok(!new Set([first]).has(second));
  } finally {
    Date.now = realNow;
    Math.random = realRandom;
  }
});

t("sameBoard ignores art order and float-roundtrip noise in rects", () => {
  const board = boardOf([art(0), art(1)]);
  const leaf = (id, r) => ({ id, a: 1, r });
  const first = { ...board, home: parseTree({ dir: "h", f: 0.5, a: leaf("a0", [0, 0, 0.5, 1]), b: leaf("a1", [0.5, 0, 0.5, 1]) }) };
  // Same arts in reverse array order, rects off by refit-roundtrip-scale float noise (< 1e-9).
  const reversedArts = { ...board, arts: [...board.arts].reverse(), home: parseTree({ dir: "h", f: 0.5, a: leaf("a0", [1e-10, 0, 0.5, 1]), b: leaf("a1", [0.5, 0, 0.5 - 1e-10, 1]) }) };
  assert.equal(sameBoard(first, reversedArts), true);
  // A real difference (a moved edge) is still a difference.
  const moved = { ...board, arts: [...board.arts].reverse(), home: parseTree({ dir: "h", f: 0.5, a: leaf("a0", [0.001, 0, 0.5, 1]), b: leaf("a1", [0.5, 0, 0.5, 1]) }) };
  assert.equal(sameBoard(first, moved), false);
});

// planBoardAdditions (D-03 Step 2): the pure planning half of useBoard.addArts.
t("planBoardAdditions throws when an art cannot be placed", () => {
  assert.throws(() => planBoardAdditions(boardOf([]), [art(0, { width: 10.5 })]), /can't be placed/);
});

t("planBoardAdditions skips duplicates and numbers renamed arts", () => {
  const board = boardOf([art(0)]);
  const { fresh, skipped } = planBoardAdditions(board, [art(0), art(1, { name: "Art 0" }), art(2)]);
  assert.equal(fresh.map((a) => a._id).length, 2, "the duplicate-spot art and the renamed one: fresh holds the usable two minus the dup");
  assert.equal(skipped, 1, "one skipped (the same-spot duplicate)");
  assert.ok(fresh.some((a) => a.name.startsWith("Art 0")), "the same-named art got a numbered final name");
});

t("planBoardAdditions reuses valid free ids on restore and mints fresh ones otherwise", () => {
  const restore = { layout: { id: "a0", a: 1, r: [0, 0, 1, 1] }, ratio: 1.6 };
  const { fresh } = planBoardAdditions(boardOf([]), [art(0), art(1, { _id: "x".repeat(MAX_ID_LENGTH + 5) }), art(2, { _id: "a0" })], restore);
  assert.equal(fresh[0]._id, "a0", "a valid caller id is reused for the restore layout");
  assert.ok(fresh[1]._id.length <= MAX_ID_LENGTH && fresh[1]._id !== "x".repeat(MAX_ID_LENGTH + 5), "an over-long caller id is replaced");
  assert.ok(fresh[2]._id !== "a0", "a second use of the same id is replaced");
  assert.equal(new Set(fresh.map((a) => a._id)).size, fresh.length, "all planned ids are unique");
});

t("planBoardAdditions throws over the memory limit and adds nothing", () => {
  const big = Array.from({ length: 4 }, (_, i) => art(10 + i, { width: 2000, height: 1900 }));
  assert.throws(() => planBoardAdditions(boardOf([]), big, null, 100 * 1024 * 1024), /Not enough memory/);
});

t("planBoardAdditions skips the spatial check on an empty board (first pack)", () => {
  const { fresh, skipped } = planBoardAdditions(boardOf([]), [art(0), art(1)], null);
  assert.equal(fresh.length, 2, "with nothing placed, every in-room art is planned (the packer fits them)");
  assert.equal(skipped, 0);
});

t("planBoardAdditions refuses an art when no gap fits even at the minimum size", () => {
  const full = buildBoard({ arts: [art(0)], layout: { id: "a0", a: 1, r: [0, 0, 1, 1] }, ratio: 1.6 }, 1.6);
  const { fresh, skipped } = planBoardAdditions(full, [art(1)], null);
  assert.equal(fresh.length, 0, "the whole board is covered, so nothing may be added");
  assert.equal(skipped, 1, "the refused art is counted as skipped");
});

t("an added art never moves or resizes an existing art in the free layout", () => {
  const half = buildBoard({ arts: [art(0)], layout: { id: "a0", a: 1, r: [0, 0, 0.4, 1] }, ratio: 1.6 }, 1.6);
  const before = computeRects(half.home).get("a0");
  const { fresh } = planBoardAdditions(half, [art(1)], null);
  assert.equal(fresh.length, 1, "the free half fits the new art");
  const next = addToBoard(half, fresh);
  const kept = computeRects(next.home).get("a0");
  assert.ok(["x", "y", "w", "h"].every((k) => Math.abs(kept[k] - before[k]) < 1e-9), "the placed art keeps its exact rect");
  const placed = computeRects(next.home).get(fresh[0]._id);
  assert.ok(placed && placed.x >= before.x + before.w - 1e-9, "the new art sits in the free half");
});

console.log(`\n${ok} reducer tests passed`);
