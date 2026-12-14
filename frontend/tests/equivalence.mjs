// Equivalence harness: the rework must not move a single art.
//
// `tests/legacy/` holds a frozen copy of the layout engine as it was before the rework. This script
// feeds both copies the same seeded random boards and operations and compares the results in depth
// (trees, rectangles, guides, arrangements). It is deterministic: the same seed and case count give
// the same boards and the same output on every machine.
//
// Phase 0 (now): identical implementations, so it passes trivially and proves the harness works.
// Phase 2 (after the optimisation): the same script must still pass. The plan asks for 5000+ cases
// there, which is slow next to the other suites, so the default is deliberately small:
//
//   npm run test:equivalence              # default cases, runs in `npm test`
//   EQUIV_CASES=5000 node tests/equivalence.mjs
//
// On failure the first divergence is printed with the inputs that produced it, and the process exits
// non-zero.

import { readFileSync } from "node:fs";
import * as current from "../src/utils/layout.js";
import * as legacy from "./legacy/layout.js";
import * as currentArrangements from "../src/utils/arrangements.js";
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
  if (!check(`moveLeafSmart(${id}, ${JSON.stringify(point)})`, moveInputs, legacy.moveLeafSmart(tree, id, point, snap, ratio), current.moveLeafSmart(tree, id, point, snap, ratio))) break;

  // resizeLeafSmart: the art's own size scaled by 0.3x-2.5x, from each of the four corners.
  const cell = legacy.computeRects(tree).get(id) ?? { w: 0.2, h: 0.2 };
  const factor = rng() < 0.15 ? 0.01 : 0.3 + rng() * 2.2;   // sometimes far below the minimum
  const corner = ["tl", "tr", "bl", "br"][Math.floor(rng() * 4)];
  const resizeInputs = { ...inputs(), tree, id, corner, cell, factor };
  if (!check(`resizeLeafSmart(${id}, ${corner}, x${factor})`, resizeInputs,
    legacy.resizeLeafSmart(tree, id, cell.w * factor, cell.h * factor, snap, corner, ratio),
    current.resizeLeafSmart(tree, id, cell.w * factor, cell.h * factor, snap, corner, ratio))) break;

  // refitTree: a window resize must only scale, never reflow (and must be reversible).
  const refitInputs = { ...inputs(), tree };
  if (!check(`refitTree(${ratio} -> ${otherRatio})`, refitInputs,
    legacy.refitTree(tree, ratio, otherRatio), current.refitTree(tree, ratio, otherRatio))) break;

  // tidyTree: the tidy action packs every art from scratch.
  if (!check(`tidyTree(${n} arts, r=${ratio})`, inputs(), legacy.tidyTree(arts, ratio), current.tidyTree(arts, ratio))) break;

  // arrange: the three computed arrangements, with every sort key and two seeds for collage.
  for (const mode of ["grid", "sorted", "collage"]) {
    const sortBy = ["name", "newest", "size"][i % 3];
    const seed = 1 + (i % 7);
    const arrangeInputs = { ...inputs(), mode, sortBy, seed };
    if (!check(`arrange(${mode}, ${n} arts, r=${ratio}, seed=${seed}, ${sortBy})`, arrangeInputs,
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
  console.log(`equivalence: ${cases} cases, ${operations} operations, all identical (${elapsed.toFixed(0)} ms, seed ${SEED})`);
}
