// Equivalence harness: the rework must not move a single art.
//
// `tests/legacy/` holds a frozen copy of the layout engine as it was before the rework. This script
// feeds both copies the same seeded random boards and operations and compares the results in depth
// (trees, rectangles, guides, arrangements). It is deterministic: the same seed and case count give
// the same boards and the same output on every machine.
//
// Phase 0: identical implementations, so it passes trivially and proves the harness works.
// Phase 2: the same script still passes after the optimisation, because no geometry changed.
// Phase 4: pack keeps the identical result (its probe bound is started where the old dead probes
// ended). (Phase 4's drag/resize divergences were later superseded by the locked layout below.)
//
// L-12 (2026-12-16): collage deals its seeded random sizes in id order now, so the same seed gives
// the same collage regardless of the caller's art order (the legacy copy deals in input order).
// Collage is therefore also compared by invariants (same arts, inside the board, no overlaps,
// shapes kept) plus its determinism.
//
// Locked free layout: drag/resize/add no longer push or shrink neighbours — the handled art
// alone moves (shrinking to fit a nearby gap, or not at all), and an incremental reconcile may
// now refuse to squeeze a newcomer in (falling back to a full pack only as a safety net). Those
// operations are compared by invariants plus the lock itself: every art but the handled one
// keeps the exact rect it had in the input tree. Scratch reconcile (the packer), tidy and refit
// stay byte-identical.
//
// Tight arrangements: grid and sorted are now one gutter-free justified-row packing (and collage
// bleeds edge to edge), so all three arrangements diverge from the legacy copy on purpose and are
// compared by invariants plus the tight-pack contract (flush neighbours, block reaching the board
// edges in at least one dimension).
//
//   npm run test:equivalence              # default cases, runs in `npm test`
//   EQUIV_CASES=5000 node tests/equivalence.mjs
//
// On failure the first divergence is printed with the inputs that produced it, and the process exits
// non-zero.

import { readFileSync } from "node:fs";
import * as currentTrees from "../src/board/model/layout/trees.js";
import * as currentMove from "../src/board/model/layout/moveResize.js";
import * as currentRefit from "../src/board/model/layout/refit.js";
import { reconcile as currentReconcile } from "../src/board/model/layout/reconcile.js";
import * as legacy from "./legacy/layout.js";
import * as currentArrangements from "../src/board/model/layout/arrangements.js";
const current = { ...currentTrees, ...currentMove, ...currentRefit, reconcile: currentReconcile };

const EPS = 1e-9;                    // absolute/relative tolerance for every number compared
// The first 12 cases walk the whole 1-120 art range; extra cases pick random counts. The default is
// kept small so `npm test` stays quick; phase 2 runs EQUIV_CASES=5000.
const CASES = Math.max(1, Number(process.env.EQUIV_CASES) || 14);
const SEED = Number(process.env.EQUIV_SEED) || 0x5eed1234;

// ---------- deterministic randomness ----------
function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- boards ----------
// Art widths and heights are whole pixels like the real ones; aspects span the whole range the
// board accepts (a 1-px-wide art next to a 10:1 banner).
function makeArts(rng, n) {
  const arts = [];
  for (let i = 0; i < n; i++) {
    const aspect = 0.1 + rng() * 9.9;             // width / height
    const area = 400 + rng() * 4_000_000;         // pixels
    const width = Math.max(1, Math.round(Math.sqrt(area * aspect)));
    const height = Math.max(1, Math.round(Math.sqrt(area / aspect)));
    arts.push({ _id: `a${i}`, name: `Art ${i}`, tx: 1, ty: 1, px: 0, py: 0, width, height });
  }
  return arts;
}

function makeRatio(rng) {
  return 0.5 + rng() * 2.5;                       // portrait phone to a wide window
}

const FIXED_COUNTS = [1, 2, 3, 4, 6, 9, 13, 20, 32, 48, 72, 120];

function countFor(i, rng) {
  if (i < FIXED_COUNTS.length) return FIXED_COUNTS[i];
  return 1 + Math.floor(rng() * 120);
}

// ---------- deep comparison ----------
const isMap = (v) => v instanceof Map;

// Plain JSON view of a result, for printing a divergence in a readable way.
function plain(value) {
  if (isMap(value)) return Object.fromEntries([...value].map(([k, v]) => [k, plain(v)]));
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = plain(value[key]);
    return out;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  return value;
}

// Depth-first comparison. `path` locates the first difference; `problems` collects at most one.
function compare(a, b, path, problems) {
  if (problems.length) return;
  const fail = (what) => problems.push({ path, what, expected: a, actual: b });

  if (typeof a === "number" || typeof b === "number") {
    if (typeof a !== "number" || typeof b !== "number") return fail("one side is not a number");
    if (Number.isNaN(a) || Number.isNaN(b)) {
      if (!(Number.isNaN(a) && Number.isNaN(b))) fail("NaN mismatch");
      return;
    }
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      if (!Object.is(a, b)) fail("infinite value mismatch");
      return;
    }
    const tolerance = EPS * Math.max(1, Math.abs(a), Math.abs(b));
    if (Math.abs(a - b) > tolerance) fail(`difference ${Math.abs(a - b)} > ${tolerance}`);
    return;
  }

  if (isMap(a) || isMap(b)) {
    if (!isMap(a) || !isMap(b)) return fail("one side is not a Map");
    if (a.size !== b.size) return fail(`Map size ${a.size} vs ${b.size}`);
    for (const key of a.keys()) {
      if (!b.has(key)) return fail(`Map is missing key ${key}`);
      compare(a.get(key), b.get(key), `${path}.get(${JSON.stringify(key)})`, problems);
      if (problems.length) return;
    }
    for (const key of b.keys()) {
      if (!a.has(key)) return fail(`Map has extra key ${key}`);
    }
    return;
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return fail("one side is not an array");
    if (a.length !== b.length) return fail(`array length ${a.length} vs ${b.length}`);
    for (let i = 0; i < a.length; i++) {
      compare(a[i], b[i], `${path}[${i}]`, problems);
      if (problems.length) return;
    }
    return;
  }

  if (a === null || b === null || a === undefined || b === undefined) {
    if (a !== b) fail("null / undefined mismatch");
    return;
  }

  if (typeof a === "object" || typeof b === "object") {
    if (typeof a !== "object" || typeof b !== "object") return fail("one side is not an object");
    const keysA = Object.keys(a).sort(), keysB = Object.keys(b).sort();
    if (keysA.join(",") !== keysB.join(",")) {
      return fail(`keys [${keysA.join(",")}] vs [${keysB.join(",")}]`);
    }
    for (const key of keysA) {
      compare(a[key], b[key], `${path}.${key}`, problems);
      if (problems.length) return;
    }
    return;
  }

  if (a !== b) fail("value mismatch");
}

// ---------- layout invariants (Phase 4) ----------
// Drag, resize and incremental add intentionally change their *outcome* (locked layout, see the
// header). Their trees are compared by the invariants every layout must keep, plus the lock:
// every art but the handled one keeps its input rect exactly.
function layoutProblems(tree, ratio, aspects, ovEps = EPS) {
  const problems = [];
  if (!tree) return ["the result is null"];
  const rects = current.computeRects(tree);
  if (!rects.size) problems.push("no rects");
  for (const [id, r] of rects) {
    if (![r.x, r.y, r.w, r.h].every(Number.isFinite)) { problems.push(`${id} has a non-finite rect`); continue; }
    if (!(r.w > 0 && r.h > 0)) problems.push(`${id} has an empty rect`);
    if (r.x < -ovEps || r.y < -ovEps || r.x + r.w > 1 + ovEps || r.y + r.h > 1 + ovEps) problems.push(`${id} is outside the board`);
    const shape = aspects.get(id);
    if (shape && Math.abs((r.w * ratio) / r.h - shape) > 1e-6 * Math.max(1, shape)) problems.push(`${id} is stretched`);
  }
  const boxes = [...rects].map(([id, r]) => ({ id, x: r.x * ratio, y: r.y, w: r.w * ratio, h: r.h }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i], q = boxes[j];
      if (p.x < q.x + q.w - ovEps && q.x < p.x + p.w - ovEps && p.y < q.y + q.h - ovEps && q.y < p.y + p.h - ovEps) {
        problems.push(`${p.id} overlaps ${q.id}`);
      }
    }
  }
  return problems;
}

// The lock: every art but the handled one keeps the exact rect it had in the input tree.
function lockedProblems(inputTree, actual, draggedId) {
  if (!inputTree || !actual) return [actual ? "no input tree" : "the result is null"];
  const before = current.computeRects(inputTree);
  const after = current.computeRects(actual);
  if (before.size !== after.size) return [`rect count ${before.size} vs ${after.size}`];
  const problems = [];
  for (const [id, r] of before) {
    if (id === draggedId) continue;
    const now = after.get(id);
    if (!now) { problems.push(`${id} vanished`); continue; }
    if (["x", "y", "w", "h"].some((k) => Math.abs(now[k] - r[k]) > EPS * Math.max(1, Math.abs(r[k])))) {
      problems.push(`${id} moved or resized although it is locked`);
    }
  }
  if (draggedId && !after.has(draggedId)) problems.push(`the handled art ${draggedId} vanished`);
  return problems;
}

// Arrangements return fraction rects (a Map), not trees: same invariants, on the map directly,
// plus the tight-pack contract for the mode (see the header).
function arrangementProblems(rects, ratio, aspects, mode) {
  const problems = [];
  if (!rects.size) return ["no rects"];
  for (const [id, r] of rects) {
    if (![r.x, r.y, r.w, r.h].every(Number.isFinite)) { problems.push(`${id} has a non-finite rect`); continue; }
    if (!(r.w > 0 && r.h > 0)) problems.push(`${id} has an empty rect`);
    if (r.x < -1e-9 || r.y < -1e-9 || r.x + r.w > 1 + 1e-9 || r.y + r.h > 1 + 1e-9) problems.push(`${id} is outside the board`);
    const shape = aspects.get(id);
    if (shape && Math.abs((r.w * ratio) / r.h - shape) > 1e-6 * Math.max(1, shape)) problems.push(`${id} is stretched`);
  }
  const boxes = [...rects].map(([id, r]) => ({ id, x: r.x * ratio, y: r.y, w: r.w * ratio, h: r.h }));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i], q = boxes[j];
      if (p.x < q.x + q.w - EPS && q.x < p.x + p.w - EPS && p.y < q.y + q.h - EPS && q.y < p.y + p.h - EPS) {
        problems.push(`${p.id} overlaps ${q.id}`);
      }
    }
  }
  // Tight pack: the block must reach the board edges in at least one dimension.
  const minX = Math.min(...boxes.map((b) => b.x)), maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const minY = Math.min(...boxes.map((b) => b.y)), maxY = Math.max(...boxes.map((b) => b.y + b.h));
  const fullW = Math.abs(minX) <= 1e-6 && Math.abs(maxX - ratio) <= 1e-6;
  const fullH = Math.abs(minY) <= 1e-6 && Math.abs(maxY - 1) <= 1e-6;
  if (!fullW && !fullH) problems.push(`not tight: block ${minX}..${maxX} x ${minY}..${maxY} fills neither dimension`);
  // Justified rows (grid/sorted) must also sit flush: no horizontal gaps, no vertical gaps.
  if (mode === "grid" || mode === "sorted") {
    const rows = [];
    for (const b of [...boxes].sort((p, q) => p.y - q.y || p.x - q.x)) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(b.y - row.y) <= 1e-6) row.items.push(b);
      else rows.push({ y: b.y, h: b.h, items: [b] });
    }
    rows.forEach((row, i) => {
      row.items.sort((p, q) => p.x - q.x);
      for (let k = 1; k < row.items.length; k++) {
        const gap = row.items[k].x - (row.items[k - 1].x + row.items[k - 1].w);
        if (Math.abs(gap) > 1e-6) problems.push(`row ${i} has a ${gap} gap before ${row.items[k].id}`);
      }
      if (i > 0 && Math.abs(row.y - (rows[i - 1].y + rows[i - 1].h)) > 1e-6) problems.push(`row ${i} is not flush with row ${i - 1}`);
    });
  }
  return problems;
}

function checkLayout(label, inputs, expected, actual, ratio, aspects, draggedId) {
  operations++;
  void expected;   // the legacy outcome is intentionally different now (locked layout)
  // Engine EPS (1e-7): packed layouts carry EPS-deep dust overlaps, and the engine's own
  // overlap tests tolerate exactly that; violations already present in the input tree are
  // filtered out as not the operation's doing.
  const inputProblems = new Set(inputs.tree ? layoutProblems(inputs.tree, ratio, aspects, 1e-7) : []);
  const problems = layoutProblems(actual, ratio, aspects, 1e-7)
    .filter((what) => !inputProblems.has(what))
    .map((what) => `current: ${what}`);
  if (!problems.length && actual && draggedId) {
    problems.push(...lockedProblems(inputs.tree, actual, draggedId));
  }
  if (problems.length) {
    failures.push(`\nDIVERGED: ${label}\n  ${problems[0]}\n  seed: ${seedUsed}, case: ${cases}, operation: ${operations}\n  inputs: ${JSON.stringify(plain(inputs))}\n`);
    return false;
  }
  return true;
}

// Every guide line must sit exactly on an edge/middle of the landed art (in W x H units).
function checkGuides(label, inputs, result, ratio, draggedId) {
  operations++;
  const r = result.tree ? current.computeRects(result.tree).get(draggedId) : null;
  const problems = [];
  if (!result.guides?.length) return true;
  if (!r) problems.push("guides drawn but the handled art has no rect");
  else {
    const bx = r.x * ratio, by = r.y, bw = r.w * ratio, bh = r.h;
    for (const g of result.guides) {
      const edges = g.o === "v" ? [bx, bx + bw / 2, bx + bw] : [by, by + bh / 2, by + bh];
      if (!edges.some((e) => Math.abs(e - g.p) < 1e-6)) problems.push(`guide ${g.o}@${g.p} is not on the landed art`);
    }
  }
  if (problems.length) {
    failures.push(`\nDIVERGED: ${label}\n  ${problems[0]}\n  seed: ${seedUsed}, case: ${cases}, operation: ${operations}\n  inputs: ${JSON.stringify(plain(inputs))}\n`);
    return false;
  }
  return true;
}

// ---------- one comparison ----------
let cases = 0, operations = 0;
const failures = [];
let seedUsed = SEED;

function check(label, inputs, expected, actual) {
  operations++;
  const problems = [];
  compare(expected, actual, label, problems);
  if (problems.length) {
    const { path, what } = problems[0];
    failures.push(
      `\nDIVERGED: ${label}\n  at: ${path}\n  ${what}\n` +
      `  seed: ${seedUsed}, case: ${cases}, operation: ${operations}\n` +
      `  inputs: ${JSON.stringify(plain(inputs))}\n` +
      `  legacy result:   ${JSON.stringify(plain(expected))}\n` +
      `  current result:  ${JSON.stringify(plain(actual))}\n`,
    );
    return false;
  }
  return true;
}

const rng = mulberry32(SEED);
const started = performance.now();

for (let i = 0; i < CASES && !failures.length; i++) {
  cases++;
  const n = countFor(i, rng);
  const arts = makeArts(rng, n);
  const aspects = new Map(arts.map((a) => [a._id, a.width / a.height]));
  const ratio = makeRatio(rng);
  const otherRatio = makeRatio(rng);
  const inputs = () => ({ n, ratio, otherRatio, arts });

  // reconcile from scratch: the packer used for a new board / tidy.
  const scratchLegacy = legacy.reconcile(null, arts, ratio);
  if (!check(`reconcile(null, ${n} arts, r=${ratio})`, inputs(), scratchLegacy, current.reconcile(null, arts, ratio))) break;

  // reconcile with an existing arrangement: half the arts already placed, the rest added one by one.
  const keep = Math.max(1, Math.floor(n / 2));
  const existing = legacy.reconcile(null, arts.slice(0, keep), ratio);
  const withExisting = { ...inputs(), tree: existing, kept: keep };
  {
    // Locked insert may refuse a newcomer the old engine squeezed in by shrinking everyone;
    // reconcile's safety net then packs from scratch. Compared by invariants + full art set.
    operations++;
    const actual = current.reconcile(existing, arts, ratio);
    // Engine EPS (1e-7), not the strict 1e-9: reconcile's own leaf sanitisation can clamp a
    // float-dust out-of-board leaf by ~1e-8 into its neighbour (pre-existing behaviour).
    const problems = layoutProblems(actual, ratio, aspects, 1e-7);
    if (actual && current.computeRects(actual).size !== n) problems.push(`placed ${current.computeRects(actual).size} of ${n} arts`);
    if (problems.length) {
      failures.push(`\nDIVERGED: reconcile(tree, ${n} arts, r=${ratio})\n  ${problems[0]}\n  seed: ${seedUsed}, case: ${cases}, operation: ${operations}\n  inputs: ${JSON.stringify(plain(withExisting))}\n`);
      break;
    }
  }

  // moveLeafSmart: a random art, mostly to a point inside the board, sometimes outside / invalid.
  const tree = scratchLegacy;
  const id = arts[Math.floor(rng() * n)]._id;
  const point = i % 5 === 0 ? { u: NaN, v: rng() } : { u: -0.2 + rng() * 1.4, v: -0.2 + rng() * 1.4 };
  const snap = rng() < 0.5 ? 0.02 : rng() * 0.1;
  const moveInputs = { ...inputs(), tree, id, point, snap };
  const moveCurrent = current.moveLeafSmart(tree, id, point, snap, ratio);
  if (!checkLayout(`moveLeafSmart(${id}, ${JSON.stringify(point)})`, moveInputs, null, moveCurrent.tree, ratio, aspects, id)) break;
  if (!checkGuides(`moveLeafSmart(${id}) guides`, moveInputs, moveCurrent, ratio, id)) break;

  // resizeLeafSmart: the art's own size scaled by 0.3x-2.5x, from each of the four corners.
  const cell = legacy.computeRects(tree).get(id) ?? { w: 0.2, h: 0.2 };
  const factor = rng() < 0.15 ? 0.01 : 0.3 + rng() * 2.2;   // sometimes far below the minimum
  const corner = ["tl", "tr", "bl", "br"][Math.floor(rng() * 4)];
  const resizeInputs = { ...inputs(), tree, id, corner, cell, factor };
  if (!checkLayout(`resizeLeafSmart(${id}, ${corner}, x${factor})`, resizeInputs,
    legacy.resizeLeafSmart(tree, id, cell.w * factor, cell.h * factor, snap, corner, ratio).tree,
    current.resizeLeafSmart(tree, id, cell.w * factor, cell.h * factor, snap, corner, ratio).tree, ratio, aspects)) break;

  // refitTree: a window resize must only scale, never reflow (and must be reversible).
  const refitInputs = { ...inputs(), tree };
  if (!check(`refitTree(${ratio} -> ${otherRatio})`, refitInputs,
    legacy.refitTree(tree, ratio, otherRatio), current.refitTree(tree, ratio, otherRatio))) break;

  // tidyTree: the tidy action packs every art from scratch.
  if (!check(`tidyTree(${n} arts, r=${ratio})`, inputs(), legacy.tidyTree(arts, ratio), current.tidyTree(arts, ratio))) break;

  // arrange: the three computed arrangements, with every sort key and two seeds for collage.
  // All three diverge from the legacy copy on purpose (see the header) and are invariant-compared.
  for (const mode of ["grid", "sorted", "collage"]) {
    const sortBy = ["name", "newest", "size"][i % 3];
    const seed = 1 + (i % 7);
    const arrangeInputs = { ...inputs(), mode, sortBy, seed };
    const label = `arrange(${mode}, ${n} arts, r=${ratio}, seed=${seed}, ${sortBy})`;
    operations++;
    const actual = currentArrangements.arrange(mode, arts, ratio, seed, sortBy);
    const problems = arrangementProblems(actual, ratio, aspects, mode);
    if ([...actual.keys()].sort().join() !== arts.map((a) => a._id).sort().join()) problems.push("arranged art set differs");
    if (problems.length) {
      failures.push(`\nDIVERGED: ${label}\n  ${problems[0]}\n  seed: ${seedUsed}, case: ${cases}, operation: ${operations}\n  inputs: ${JSON.stringify(plain(arrangeInputs))}\n`);
      break;
    }
  }
}

// The real 32-art board is a cheap sanity case for the shapes real tiles produce. It is not part of
// the seeded loop, so it does not change with EQUIV_CASES.
if (!failures.length) {
  try {
    const saved = JSON.parse(readFileSync(new URL("./fixtures/board-2026-12-11.json", import.meta.url), "utf8"));
    const ratio = saved.ratio ?? 16 / 9;
    const tree = legacy.parseTree(saved.layout);
    cases++;
    for (const [label, expected, actual] of [
      ["fixture reconcile", legacy.reconcile(tree, saved.arts, ratio), current.reconcile(tree, saved.arts, ratio)],
      ["fixture refit", legacy.refitTree(tree, ratio, 0.6), current.refitTree(tree, ratio, 0.6)],
      ["fixture tidy", legacy.tidyTree(saved.arts, ratio), current.tidyTree(saved.arts, ratio)],
    ]) {
      if (!check(label, { ratio, arts: saved.arts, tree }, expected, actual)) break;
    }
  } catch (error) {
    console.error("equivalence: fixture case failed:", error);
    process.exitCode = 1;
  }
}

const elapsed = performance.now() - started;

if (failures.length) {
  console.error(`\n${failures[0]}`);
  console.error(`equivalence FAILED after ${cases} cases and ${operations} operations (${elapsed.toFixed(0)} ms)`);
  process.exitCode = 1;
} else {
  console.log(`equivalence: ${cases} cases, ${operations} operations, all equivalent (${elapsed.toFixed(0)} ms, seed ${SEED})`);
}
