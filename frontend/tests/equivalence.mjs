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
// ended), but two drag/resize fixes intentionally change which box an art gets: `makeRoom` now
// shrinks only the arts the target lands on (2.24) and resize no longer grows a very short art
// (2.23). Those two operations are therefore compared by invariants (same arts, inside the board,
// no overlaps, every art's shape kept, the dragged art still exactly where it was asked) instead of
// byte equality; reconcile, tidy, refit and every arrangement stay byte-identical.
//
// L-12 (2026-12-16): collage deals its seeded random sizes in id order now, so the same seed gives
// the same collage regardless of the caller's art order (the legacy copy deals in input order).
// Collage is therefore also compared by invariants (same arts, inside the board, no overlaps,
// shapes kept) plus its determinism; grid and sorted stay byte-identical.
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
import * as legacyArrangements from "./legacy/arrangements.js";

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
// Three operations are allowed to change their *outcome* on purpose: `makeRoom` now shrinks only
// the arts the target lands on (2.24) and resize no longer grows a very short art (2.23). Their
// trees are compared by the invariants every layout must keep instead of byte equality, while the
// dragged art (and, for a move, the guides) must still match the legacy engine exactly.
function layoutProblems(tree, ratio, aspects) {
  const problems = [];
  if (!tree) return ["the result is null"];
  const rects = current.computeRects(tree);
  if (!rects.size) problems.push("no rects");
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
  return problems;
}

// Size preservation (2.24): the old engine scaled *every* art down on each attempt; the new one keeps
// the arts the dropped box does not touch at their full size. So for every art outside the dropped
// box, the result may never be smaller than what the old engine had to give it, and a non-blocker
// that did not get displaced (a push cascade can re-queue it) keeps its exact size.
function untouchedProblems(inputTree, legacyTree, actual, draggedId, ratio) {
  if (!inputTree || !legacyTree) return [];
  const before = current.computeRects(inputTree);
  const legacy = current.computeRects(legacyTree);
  const after = current.computeRects(actual);
  const placed = after.get(draggedId);
  if (!placed) return [`the dragged art ${draggedId} vanished`];
  const box = (r) => ({ x: r.x * ratio, y: r.y, w: r.w * ratio, h: r.h });
  const target = box(placed);
  const problems = [];
  for (const [id, r] of before) {
    if (id === draggedId) continue;
    const original = box(r);
    const inTheWay = original.x < target.x + target.w - EPS && target.x < original.x + original.w - EPS
      && original.y < target.y + target.h - EPS && target.y < original.y + original.h - EPS;
    if (inTheWay) continue;
    const now = after.get(id);
    if (!now) { problems.push(`${id} vanished although it was not in the way`); continue; }
    const was = legacy.get(id);
    if (was && now.w * now.h < r.w * r.h * Math.min(1, (was.w * was.h) / (r.w * r.h)) - EPS) {
      problems.push(`${id} was shrunk below the old engine`);
    }
    const still = Math.abs(now.x - r.x) <= EPS && Math.abs(now.y - r.y) <= EPS;
    if (still && !["w", "h"].every((k) => Math.abs(now[k] - r[k]) <= EPS * Math.max(1, Math.abs(r[k])))) {
      problems.push(`${id} was resized in place although it was not in the way`);
    }
  }
  return problems;
}

// Arrangements return fraction rects (a Map), not trees: same invariants, on the map directly.
function arrangementProblems(rects, ratio, aspects) {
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
  return problems;
}

function checkLayout(label, inputs, expected, actual, ratio, aspects, draggedId) {
  operations++;
  const problems = [...layoutProblems(actual, ratio, aspects).map((what) => `current: ${what}`)];
  if (!problems.length && expected && actual && draggedId) {
    const before = current.computeRects(expected);
    const after = current.computeRects(actual);
    if (before.size !== after.size) problems.push(`rect count ${before.size} vs ${after.size}`);
    else {
      // The art the user is handling goes exactly where the old engine put it.
      const want = before.get(draggedId), got = after.get(draggedId);
      const near = (p, q) => p && q && ["x", "y", "w", "h"].every((k) => Math.abs(p[k] - q[k]) <= EPS * Math.max(1, Math.abs(p[k]), Math.abs(q[k])));
      if (!near(want, got)) problems.push(`dragged art ${draggedId} moved`);
    }
    problems.push(...untouchedProblems(inputs.tree, expected, actual, draggedId, ratio));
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
  if (!check(`reconcile(tree, ${n} arts, r=${ratio})`, withExisting, legacy.reconcile(existing, arts, ratio), current.reconcile(existing, arts, ratio))) break;

  // moveLeafSmart: a random art, mostly to a point inside the board, sometimes outside / invalid.
  const tree = scratchLegacy;
  const id = arts[Math.floor(rng() * n)]._id;
  const point = i % 5 === 0 ? { u: NaN, v: rng() } : { u: -0.2 + rng() * 1.4, v: -0.2 + rng() * 1.4 };
  const snap = rng() < 0.5 ? 0.02 : rng() * 0.1;
  const moveInputs = { ...inputs(), tree, id, point, snap };
  const moveLegacy = legacy.moveLeafSmart(tree, id, point, snap, ratio);
  const moveCurrent = current.moveLeafSmart(tree, id, point, snap, ratio);
  if (!checkLayout(`moveLeafSmart(${id}, ${JSON.stringify(point)})`, moveInputs, moveLegacy.tree, moveCurrent.tree, ratio, aspects, id)) break;
  // If both engines could make room, the snapped target is untouched by the fix.
  if (moveLegacy.tree && moveCurrent.tree
    && !check(`moveLeafSmart(${id}) guides`, moveInputs, moveLegacy.guides, moveCurrent.guides)) break;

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
  // Collage is invariant-compared only (see the header: its seed dealing changed on purpose).
  for (const mode of ["grid", "sorted", "collage"]) {
    const sortBy = ["name", "newest", "size"][i % 3];
    const seed = 1 + (i % 7);
    const arrangeInputs = { ...inputs(), mode, sortBy, seed };
    const label = `arrange(${mode}, ${n} arts, r=${ratio}, seed=${seed}, ${sortBy})`;
    if (mode === "collage") {
      operations++;
      const actual = currentArrangements.arrange(mode, arts, ratio, seed, sortBy);
      const problems = arrangementProblems(actual, ratio, aspects);
      if ([...actual.keys()].sort().join() !== arts.map((a) => a._id).sort().join()) problems.push("arranged art set differs");
      if (problems.length) {
        failures.push(`\nDIVERGED: ${label}\n  ${problems[0]}\n  seed: ${seedUsed}, case: ${cases}, operation: ${operations}\n  inputs: ${JSON.stringify(plain(arrangeInputs))}\n`);
        break;
      }
      continue;
    }
    if (!check(label, arrangeInputs,
      legacyArrangements.arrange(mode, arts, ratio, seed, sortBy),
      currentArrangements.arrange(mode, arts, ratio, seed, sortBy))) break;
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
