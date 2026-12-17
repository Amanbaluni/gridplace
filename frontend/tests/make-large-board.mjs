// Generates tests/fixtures/board-large.json: a deterministic 100-art board of about 39 million
// pixels, used by the performance harness (e2e/perf.spec.js). It is committed so every run, on every
// machine, loads exactly the same board.
//
//   node tests/make-large-board.mjs
//
// The board is intentionally shaped like a real wplace board:
//   * whole-pixel sizes with aspects from 0.4 to 2.5, so both banners and tall pieces are present
//   * every art lies inside one 1000 x 1000 wplace tile, in a 10 x 10 tile block, so the perf run
//     asks for 100 distinct tiles instead of hundreds
//   * a free layout made by the real layout engine, so the free mode opens without a reflow
//   * total pixels just under the shipped 40M cap (MAX_BOARD_PIXELS), so no art is excluded on load
//
// The output must stay byte-identical between runs; regenerate only when the fixture is meant to
// change, and commit the result together with this script.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MAX_BOARD_ARTS, MAX_BOARD_PIXELS, isValidArt } from "../src/utils/artValidation.js";
import { computeRects } from "../src/board/model/layout/trees.js";
import { reconcile } from "../src/board/model/layout/reconcile.js";
import { parseBoardFile } from "../src/services/boardFile.js";

const SEED = 20260101;
const COUNT = 100;
const RATIO = 16 / 9;
const BASE_TILE_X = 1400, BASE_TILE_Y = 780;   // a busy-looking region, far from the canvas edge
const TILE_SIZE = 1000;

// mulberry32 again: the generators only differ in seed, and keeping the copy inline means the fixture
// does not depend on a test helper that may move.
function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(SEED);
const arts = [];
for (let i = 0; i < COUNT; i++) {
  // 380k-390k pixels per art: 100 of them stay just under the 40M cap, and even at the widest
  // aspect (2.5) the art is 987 x 395, so it fits inside a single tile with room for an offset.
  // The first two arts pin the ends of the 0.4-2.5 range exactly, so the fixture always spans it.
  const area = i < 2 ? 400_000 : 380_000 + Math.floor(rand() * 10_000);
  const aspect = i === 0 ? 0.4 : i === 1 ? 2.5 : 0.4 + rand() * 2.1;
  const width = i === 0 ? 400 : i === 1 ? 1000 : Math.round(Math.sqrt(area * aspect));
  const height = i === 0 ? 1000 : i === 1 ? 400 : Math.round(Math.sqrt(area / aspect));
  const px = width === TILE_SIZE ? 0 : Math.floor(rand() * (TILE_SIZE - width + 1));
  const py = height === TILE_SIZE ? 0 : Math.floor(rand() * (TILE_SIZE - height + 1));
  arts.push({
    _id: `large-${String(i).padStart(3, "0")}`,
    name: `Large art ${String(i + 1).padStart(3, "0")} (${width} x ${height})`,
    tx: BASE_TILE_X + (i % 10),
    ty: BASE_TILE_Y + Math.floor(i / 10),
    px, py, width, height,
  });
}

const totalPixels = arts.reduce((sum, art) => sum + art.width * art.height, 0);

// Fail loudly rather than write a fixture the app would reject or trim.
const problems = [];
if (arts.length !== COUNT) problems.push(`expected ${COUNT} arts`);
if (arts.length > MAX_BOARD_ARTS) problems.push(`over the ${MAX_BOARD_ARTS}-art cap`);
if (totalPixels > MAX_BOARD_PIXELS) problems.push(`${totalPixels} px over the ${MAX_BOARD_PIXELS}-px cap`);
for (const art of arts) if (!isValidArt(art)) problems.push(`invalid art ${art._id}`);
const aspects = arts.map((art) => art.width / art.height);
if (Math.min(...aspects) < 0.4 || Math.max(...aspects) > 2.5) problems.push("aspect outside 0.4-2.5");

const layout = reconcile(null, arts, RATIO);
if (!layout || computeRects(layout).size !== COUNT) problems.push("the layout engine could not place every art");

if (problems.length) {
  console.error(`refusing to write a broken fixture:\n  ${problems.join("\n  ")}`);
  process.exitCode = 1;
} else {
  const file = {
    type: "gridplace-board",
    version: 1,
    // fixed so the committed file is stable; the app never reads it
    exportedAt: "2026-12-14T00:00:00.000Z",
    arts,
    layout,
    ratio: RATIO,
  };
  const text = `${JSON.stringify(file, null, 2)}\n`;

  // The same validation the import path applies: a fixture that cannot be imported is useless.
  const parsed = parseBoardFile(text);
  if (parsed.arts.length !== COUNT) {
    console.error(`refusing to write: parseBoardFile kept ${parsed.arts.length} of ${COUNT} arts`);
    process.exitCode = 1;
  } else {
    const target = fileURLToPath(new URL("./fixtures/board-large.json", import.meta.url));
    const previous = (() => {
      try { return readFileSync(target, "utf8"); } catch { return null; }
    })();
    writeFileSync(target, text);
    const tiles = new Set();
    for (const art of arts) tiles.add(`${art.tx}/${art.ty}`);
    console.log(`board-large.json: ${COUNT} arts, ${(totalPixels / 1e6).toFixed(1)}M px, ` +
      `aspects ${Math.min(...aspects).toFixed(2)}-${Math.max(...aspects).toFixed(2)}, ${tiles.size} tiles`);
    console.log(previous === text ? "fixture unchanged" : "fixture written");
  }
}
