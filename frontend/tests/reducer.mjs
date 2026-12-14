import assert from "node:assert/strict";
import { addToBoard, applyLayoutChange, buildBoard, removeArtFromBoard } from "../src/board/state/boardReducer.js";
import { computeRects } from "../src/utils/layout.js";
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

console.log(`\n${ok} reducer tests passed`);
