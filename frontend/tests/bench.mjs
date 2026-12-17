// Node benchmark for the pure layout engine, on the committed 100-art fixture.
// Run from frontend/: `node tests/bench.mjs` (or `npm run bench`).
//
// It reports: moveLeafSmart, resizeLeafSmart, collageLayout, reconcile from scratch and
// reconcile per add. Keep the same script for before/after comparisons so they mean something.
//
// Manual before/after tool, not a gate: averages over a few samples on this machine say nothing
// portable. The gating harness is e2e/perf.spec.js (`npm run test:perf`) against its baseline.

import { readFileSync } from "node:fs";
import { arrange } from "../src/board/model/layout/arrangements.js";
import { computeRects } from "../src/board/model/layout/trees.js";
import { moveLeafSmart, prepareMove, prepareResize, resizeLeafSmart } from "../src/board/model/layout/moveResize.js";
import { reconcile } from "../src/board/model/layout/reconcile.js";
import { tidyTree } from "../src/board/model/layout/refit.js";

const board = JSON.parse(readFileSync(new URL("./fixtures/board-large.json", import.meta.url), "utf8"));
const arts = board.arts;
const ratio = board.ratio ?? 16 / 9;
const tree = reconcile(null, arts, ratio);
const rects = computeRects(tree);
const ids = arts.map((art) => art._id);

// deterministic pseudo-random source, so two runs of the benchmark are comparable
let t = 0x9e3779b9;
const rand = () => {
  t = (t + 0x6d2b79f5) >>> 0;
  let r = Math.imul(t ^ (t >>> 15), 1 | t);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
};

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const avg = samples.reduce((sum, n) => sum + n, 0) / samples.length;
  return {
    avg,
    p50: sorted[Math.floor(sorted.length * 0.5)],
    p95: sorted[Math.floor(sorted.length * 0.95)],
    worst: sorted[sorted.length - 1],
  };
}

const ms = (n) => `${n.toFixed(1)} ms`;
function report(label, fn, runs = 1, ops = runs) {
  const samples = [];
  let result;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    result = fn(i);
    samples.push(performance.now() - start);
  }
  const s = stats(samples);
  console.log(`${label.padEnd(42)} ${ms(s.avg).padStart(9)} avg ${ms(s.worst).padStart(9)} worst  (${ops} ops)`);
  return result;
}

console.log(`board-large: ${arts.length} arts, ${(arts.reduce((n, a) => n + a.width * a.height, 0) / 1e6).toFixed(1)}M px, ratio ${ratio.toFixed(3)}\n`);

report("reconcile from scratch", () => reconcile(null, arts, ratio), 5);
report("tidyTree", () => tidyTree(arts, ratio), 3);
report("moveLeafSmart (100 steps)", (i) => moveLeafSmart(tree, ids[i % ids.length], { u: 0.1 + rand() * 0.8, v: 0.1 + rand() * 0.8 }, 0.02, ratio), 100);
report("resizeLeafSmart (100 steps)", (i) => {
  const id = ids[i % ids.length];
  const cell = rects.get(id) ?? { w: 0.2, h: 0.2 };
  return resizeLeafSmart(tree, id, cell.w * (0.6 + rand()), cell.h * (0.6 + rand()), 0.02, i % 2 ? "tl" : "br", ratio);
}, 100);

// The pointer gesture path: prepare once per gesture, step the handled rect every frame.
const moveCtx = prepareMove(tree, ids[0], ratio);
report("move step (prepared, 100 steps)", () => moveCtx.step({ u: 0.1 + rand() * 0.8, v: 0.1 + rand() * 0.8 }, 0.02), 100);
const resizeCell = rects.get(ids[0]) ?? { w: 0.2, h: 0.2 };
const resizeCtx = prepareResize(tree, ids[0], "br", ratio);
report("resize step (prepared, 100 steps)", () => resizeCtx.step(resizeCell.w * (0.6 + rand()), resizeCell.h * (0.6 + rand()), 0.02), 100);
report("collageLayout", () => arrange("collage", arts, ratio, 3), 3);

// Reconcile per added art against a board that already holds 60 of them: the import path.
const half = reconcile(null, arts.slice(0, 60), ratio);
report("reconcile per add (60 arts)", () => reconcile(half, arts, ratio), 5);
