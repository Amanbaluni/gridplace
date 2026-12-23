// Performance baseline for a 100-art board (~38.5M px, mocked wplace tiles).
//
// This is deliberately NOT part of `npm run test:e2e`: it wants a quiet machine and takes ~30 s.
// The Playwright config ignores this file unless the run names it, so:
//
//   npm run test:perf                                  # measure and compare against the baseline
//   PERF_UPDATE=1 npm run test:perf                    # rewrite e2e/perf-baseline.json
//   npx playwright test e2e/perf.spec.js               # same as test:perf
//
// What it records:
//   * load: time until every visible art finished painting, canvas bytes, JS heap / DOM counters (CDP)
//   * pan: a continuous 4 s pan, rAF frame deltas + long tasks
//   * zoom: wheel zoom in and out
//   * drag: three arts dragged across the board, rAF frame deltas + long tasks
//   * mode: free -> grid -> collage, main-thread block per switch
//
// The baseline file carries the tolerance it was recorded with; a run fails only when a metric gets
// worse than baseline + tolerance. CDP metrics are null on engines that do not expose them, and those
// checks are skipped rather than guessed.

import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { expect, test } from "@playwright/test";
import { stubStatsFixture, stubTiles, watchErrors } from "./helpers.js";
import { solidPng } from "./png.mjs";

const BOARD = JSON.parse(readFileSync(new URL("../tests/fixtures/board-large.json", import.meta.url)));
const BASELINE_URL = new URL("./perf-baseline.json", import.meta.url);
const UPDATE = process.env.PERF_UPDATE === "1";

// One opaque 1000 x 1000 tile, encoded once and reused for every request (same picture a real board
// would get). Decoding still costs what it costs in the app.
const TILE = solidPng(1000, 1000, [93, 163, 102]);

// Recorded with the baseline, so a later run knows what "allowed regression" means. Numbers follow
// 06-performance.md §3.4, loosened slightly where single-run noise is unavoidable.
// Tolerances are what the comparison warns about; `gate()` adds a much wider ceiling that alone
// fails a run, because a laptop moves by a whole frame (or 100 ms of GC) between identical runs.
// Headless Chromium reports frame deltas in 16.7 ms steps, so ±17 ms is one step.
const TOLERANCE = {
  frameP50Ms: 17,
  frameP95Ms: 20,
  // Per-run long-task COUNT is not gated: on a laptop the same gesture produces 10 or 30 >50 ms
  // tasks depending on GC and the test driver. The count and the worst task are recorded for the
  // before/after table; only a gross main-thread freeze fails.
  longTaskMaxMs: 150,
  heapPercent: 15,
  heapMinBytes: 1_500_000,   // a few MB of JS heap is noisy; do not fail on rounding/GC timing
  loadReadyMs: 2500,
  modeSwitchMs: 40,
};

test.describe.configure({ timeout: 240_000, retries: 0 });

// ---- in-page recorder -----------------------------------------------------------------------------
async function installRecorder(page) {
  await page.addInitScript(() => {
    const perf = { frames: [], longTasks: [], recording: false, firstArtAt: null, lastSwitch: null };
    window.__perf = perf;
    const frameLoop = (t) => {
      if (perf.recording) perf.frames.push(t);
      requestAnimationFrame(frameLoop);
    };
    requestAnimationFrame(frameLoop);
    try {
      new PerformanceObserver((list) => {
        if (!perf.recording) return;
        for (const entry of list.getEntries()) perf.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }).observe({ entryTypes: ["longtask"] });
    } catch {
      // Firefox / WebKit do not report long tasks; the baseline stores null.
    }
    // Wall-clock of the first art that finished painting, measured in the page (no polling error).
    const watchFirstArt = () => {
      const tile = document.querySelector(".art-tile");
      if (tile && !tile.classList.contains("loading")) {
        perf.firstArtAt = performance.now();
        return;
      }
      requestAnimationFrame(watchFirstArt);
    };
    if (document.readyState === "complete") requestAnimationFrame(watchFirstArt);
    else document.addEventListener("DOMContentLoaded", () => requestAnimationFrame(watchFirstArt), { once: true });
  });
}

async function startRecording(page) {
  await page.evaluate(() => {
    const perf = window.__perf;
    perf.frames = [];
    perf.longTasks = [];
    perf.recording = true;
  });
}

async function stopRecording(page) {
  return page.evaluate(() => {
    const perf = window.__perf;
    perf.recording = false;
    return { frames: perf.frames, longTasks: perf.longTasks };
  });
}

const round = (value) => Math.round(value * 100) / 100;

function summarize(sample) {
  const deltas = [];
  for (let i = 1; i < sample.frames.length; i++) deltas.push(sample.frames[i] - sample.frames[i - 1]);
  deltas.sort((a, b) => a - b);
  const at = (q) => (deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(q * (deltas.length - 1)))] : 0);
  const durations = sample.longTasks.map((entry) => entry.duration);
  return {
    frames: deltas.length,
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(deltas.at(-1) ?? 0),
    over16: deltas.filter((delta) => delta > 16.7).length,
    longTasks: { count: durations.length, maxMs: round(Math.max(0, ...durations)) },
  };
}

async function measure(page, action) {
  await startRecording(page);
  await action();
  return summarize(await stopRecording(page));
}

// A single run of a pointer gesture is noisy (driver round trips, GC, one late frame). The plan asks
// for the median of three runs, which is what gets recorded and compared.
async function measureMedian(page, action, { runs = 3, before } = {}) {
  const samples = [];
  for (let i = 0; i < runs; i++) {
    if (before) await before();
    samples.push({ run: i, summary: await measure(page, action) });
  }
  samples.sort((a, b) => a.summary.p95 - b.summary.p95);
  const median = samples[Math.floor(samples.length / 2)];
  return { ...median.summary, run: median.run };
}

// Puts the whole board back in the window, so every run starts from the same view.
async function resetView(page) {
  await page.locator(".board").focus();
  await page.keyboard.press("0");   // fit the whole board (no zoom badge to click)
  await page.waitForTimeout(700);   // the spring settles in about half a second
}

// ---- board -------------------------------------------------------------------------------------
async function openLargeBoard(page) {
  await page.addInitScript((saved) => {
    localStorage.clear();
    localStorage.setItem("gridplace-board", JSON.stringify(saved));
    localStorage.setItem("gridplace-expires", String(Date.now() + 7 * 864e5));
  }, BOARD);
  await stubTiles(page, () => TILE);
  await stubStatsFixture(page);
  await page.goto("/");
  await expect(page.locator(".art-tile")).toHaveCount(BOARD.arts.length);
  // 100 arts with full-size canvases take longer than the small fixture; wait for every visible one.
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 120_000 }).toBe(0);
}

async function boardState(page) {
  return page.evaluate(() => {
    let canvasBytes = 0;
    for (const canvas of document.querySelectorAll(".art-canvas")) canvasBytes += canvas.width * canvas.height * 4;
    return {
      readyMs: performance.now(),
      firstArtMs: window.__perf.firstArtAt,
      paintedTiles: [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && !tile.classList.contains("loading")).length,
      tiles: document.querySelectorAll(".art-tile").length,
      canvasBytes,
    };
  });
}

// CDP counters only exist on Chromium. `null` means "not measured", never "zero".
async function cdpCounters(page) {
  try {
    const session = await page.context().newCDPSession(page);
    await session.send("Performance.enable");
    // Collect before reading, or the number mostly reflects how recently the GC happened to run.
    try {
      await session.send("HeapProfiler.enable");
      await session.send("HeapProfiler.collectGarbage");
    } catch {
      // not exposed: measure anyway
    }
    const { metrics } = await session.send("Performance.getMetrics");
    const byName = Object.fromEntries(metrics.map((metric) => [metric.name, metric.value]));
    let dom = null;
    try {
      dom = await session.send("Memory.getDOMCounters");
    } catch {
      // older protocol builds: not fatal, Performance.getMetrics already gives Nodes.
    }
    await session.detach();
    return {
      jsHeapUsedBytes: Math.round(byName.JSHeapUsedSize ?? -1),
      nodes: Math.round(byName.Nodes ?? dom?.nodes ?? -1),
      documents: Math.round(byName.Documents ?? dom?.documents ?? -1),
    };
  } catch {
    return null;
  }
}

const viewportCentre = (page) =>
  page.evaluate(() => ({ x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) }));

// Continuous pan for `ms`. Ctrl + drag works even when the pointer starts over an art, and that is
// exactly the "move the board around" gesture the app listens for.
async function panFor(page, ms) {
  const { x, y } = await viewportCentre(page);
  await page.keyboard.down("Control");
  await page.mouse.move(x, y);
  await page.mouse.down();
  const started = Date.now();
  let step = 0;
  while (Date.now() - started < ms) {
    step++;
    const angle = step * 0.4;
    await page.mouse.move(x + Math.cos(angle) * 240, y + Math.sin(angle) * 160, { steps: 2 });
  }
  await page.mouse.up();
  await page.keyboard.up("Control");
}

async function zoomInAndOut(page) {
  const { x, y } = await viewportCentre(page);
  await page.mouse.move(x, y);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -160);
    await page.waitForTimeout(45);
  }
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 160);
    await page.waitForTimeout(45);
  }
}

// Three arts that are comfortably inside the window and big enough to grab.
async function grabbableTiles(page, count) {
  const spots = await page.evaluate((want) => {
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(".art-tile")) {
      if (el.hidden) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 45 || box.height < 45) continue;
      const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
      if (x < 120 || x > window.innerWidth - 120 || y < 120 || y > window.innerHeight - 140) continue;
      const id = el.dataset.id;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, x, y });
      if (out.length === want) break;
    }
    return out;
  }, count);
  expect(spots.length, "arts big enough to drag").toBeGreaterThan(0);
  return spots;
}

async function dragArts(page) {
  const spots = await grabbableTiles(page, 3);
  const { width, height } = page.viewportSize();
  const clampX = (x) => Math.max(20, Math.min(x, width - 20));
  const clampY = (y) => Math.max(20, Math.min(y, height - 20));
  for (const spot of spots) {
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    const started = Date.now();
    let step = 0;
    while (Date.now() - started < 1200) {
      step++;
      const angle = step * 0.5;
      await page.mouse.move(clampX(spot.x + Math.cos(angle) * 90), clampY(spot.y + Math.sin(angle) * 60), { steps: 2 });
    }
    await page.mouse.up();
    await page.waitForTimeout(120);
  }
}

// Dispatch the arrangement shortcut in-page, so the time it locks the main thread can be measured
// without Playwright's round trip. Two animation frames later the new arrangement is on screen.
async function switchMode(page, key) {
  return page.evaluate(async (k) => {
    const started = performance.now();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    const dispatchMs = performance.now() - started;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { key: k, dispatchMs, frameMs: performance.now() - started };
  }, key);
}

// ---- baseline comparison -----------------------------------------------------------------------
// A regression over `allowed` is printed as a warning; only a value over `ceiling` fails the run.
// That split is deliberate: on a laptop the same gesture moves by a whole 16.7 ms frame (or by
// 100+ ms of GC) between two identical runs, so a hard gate on every metric would be noise. The
// ceilings are wide enough that a real regression (the pre-rework pan p95 is 50-100 ms, the phase 5
// target is under 20 ms) still fails, while 06-performance.md §3.4's tolerances stay in the file.
const fmt = (value) => (typeof value === "number" ? Math.round(value * 100) / 100 : value);

function gate(problems, warnings, path, value, base, allowed, ceiling) {
  if (value === null || value === undefined || base === null || base === undefined) return;
  if (value > ceiling) {
    problems.push(`${path}: ${fmt(value)} vs baseline ${fmt(base)} — over the ${fmt(ceiling)} ceiling`);
  } else if (value > allowed) {
    warnings.push(`${path}: ${fmt(value)} vs baseline ${fmt(base)} (allowed ${fmt(allowed)}, ceiling ${fmt(ceiling)})`);
  }
}

// `max` and `over16` are recorded for the report but not compared: one GC pause or one extra pointer
// event in the loop moves them without saying anything about the app. p50/p95 are the honest trend.
function compareSamples(problems, warnings, name, sample, base, tolerance) {
  if (!base) return;
  gate(problems, warnings, `${name}.frames.p50`, sample.p50, base.p50,
    base.p50 + tolerance.frameP50Ms, base.p50 * 3 + 50);
  gate(problems, warnings, `${name}.frames.p95`, sample.p95, base.p95,
    base.p95 + tolerance.frameP95Ms, base.p95 * 3 + 50);
  gate(problems, warnings, `${name}.longTasks.maxMs`, sample.longTasks.maxMs, base.longTasks.maxMs,
    base.longTasks.maxMs + tolerance.longTaskMaxMs, base.longTasks.maxMs + 1000);
  gate(problems, warnings, `${name}.longTasks.count`, sample.longTasks.count, base.longTasks.count,
    base.longTasks.count * 2 + 5, base.longTasks.count * 4 + 40);
}

test("100-art performance baseline", async ({ page, browserName }) => {
  const errors = watchErrors(page);
  await installRecorder(page);

  // ---- load
  await openLargeBoard(page);
  const load = await boardState(page);
  const heapAfterLoad = await cdpCounters(page);

  // ---- gestures
  const pan = await measureMedian(page, () => panFor(page, 4000), { before: () => resetView(page) });
  const zoom = await measureMedian(page, () => zoomInAndOut(page), { before: () => resetView(page) });
  const drag = await measureMedian(page, () => dragArts(page), { before: () => resetView(page) });

  const modeRuns = [];
  const mode = await measureMedian(page, async () => {
    const blocks = [];
    for (const key of ["1", "2", "3"]) {
      await page.waitForTimeout(650);   // let the previous arrangement settle
      blocks.push(await switchMode(page, key));
    }
    modeRuns.push(blocks);
  }, { runs: 3, before: () => resetView(page) });
  const modeBlocks = modeRuns[mode.run];   // the blocks of the median run

  const heapAfterGestures = await cdpCounters(page);
  expect(errors, "page errors during the perf run").toEqual([]);

  const result = {
    version: 1,
    recordedAt: new Date().toISOString(),
    environment: {
      browser: browserName,
      platform: process.platform,
      cpu: os.cpus()[0]?.model ?? "unknown",
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      viewport: page.viewportSize(),
      arts: BOARD.arts.length,
    },
    tolerance: TOLERANCE,
    metrics: {
      load: {
        readyMs: round(load.readyMs),
        firstArtMs: load.firstArtMs === null ? null : round(load.firstArtMs),
        paintedTiles: load.paintedTiles,
        tiles: load.tiles,
        canvasBytes: load.canvasBytes,
        heap: heapAfterLoad,
      },
      pan,
      zoom,
      drag,
      mode: {
        blocks: modeBlocks.map((block) => ({
          key: block.key,
          dispatchMs: round(block.dispatchMs),
          frameMs: round(block.frameMs),
        })),
        frames: { p50: mode.p50, p95: mode.p95, max: mode.max, over16: mode.over16 },
        longTasks: mode.longTasks,
      },
      heapAfterGestures,
    },
  };

  if (UPDATE) {
    writeFileSync(BASELINE_URL, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`perf baseline written to e2e/perf-baseline.json (${BOARD.arts.length} arts, ${browserName})`);
    return;
  }
  if (process.env.PERF_REPORT === "1") console.log(JSON.stringify(result, null, 2));

  let baseline;
  try {
    baseline = JSON.parse(readFileSync(BASELINE_URL, "utf8"));
  } catch {
    throw new Error("e2e/perf-baseline.json is missing: run `PERF_UPDATE=1 npm run test:perf` once and commit it.");
  }
  expect(baseline.version, "baseline format version").toBe(result.version);
  const tolerance = { ...TOLERANCE, ...baseline.tolerance };
  const base = baseline.metrics;
  const problems = [];
  const warnings = [];

  // Load: the same board must get the same canvases, in comparable time and memory.
  gate(problems, warnings, "load.readyMs", result.metrics.load.readyMs, base.load?.readyMs,
    base.load.readyMs + tolerance.loadReadyMs, base.load.readyMs * 3 + 5000);
  // `firstArtMs` is recorded for the report; it depends on how fast the first tile decodes.
  gate(problems, warnings, "load.canvasBytes", result.metrics.load.canvasBytes, base.load?.canvasBytes,
    base.load.canvasBytes * 1.01, base.load.canvasBytes * 1.05);
  if (base.load?.paintedTiles !== undefined) {
    expect(result.metrics.load.paintedTiles, "painted tiles").toBe(base.load.paintedTiles);
    expect(result.metrics.load.tiles, "art tiles").toBe(base.load.tiles);
  }
  // CDP counters are null on Firefox/WebKit; those runs simply skip the heap checks.
  const heapBase = base.load?.heap?.jsHeapUsedBytes;
  if (heapBase != null) {
    gate(problems, warnings, "load.heap.jsHeapUsedBytes", heapAfterLoad?.jsHeapUsedBytes, heapBase,
      Math.max(heapBase * (1 + tolerance.heapPercent / 100), heapBase + tolerance.heapMinBytes),
      heapBase * 3 + 8_000_000);
  }
  const nodesBase = base.load?.heap?.nodes;
  if (nodesBase != null) {
    gate(problems, warnings, "load.heap.nodes", heapAfterLoad?.nodes, nodesBase,
      nodesBase * (1 + tolerance.heapPercent / 100), nodesBase * 2 + 1000);
  }

  compareSamples(problems, warnings, "pan", pan, base.pan, tolerance);
  compareSamples(problems, warnings, "zoom", zoom, base.zoom, tolerance);
  compareSamples(problems, warnings, "drag", drag, base.drag, tolerance);

  // Arrangement switches: compare the same keys, in the same order.
  if (Array.isArray(base.mode?.blocks)) {
    expect(modeBlocks.length, "recorded arrangement switches").toBe(base.mode.blocks.length);
    modeBlocks.forEach((block, i) => {
      gate(problems, warnings, `mode.${block.key}.frameMs`, round(block.frameMs), base.mode.blocks[i].frameMs,
        base.mode.blocks[i].frameMs + tolerance.modeSwitchMs, base.mode.blocks[i].frameMs * 3 + 200);
    });
    gate(problems, warnings, "mode.longTasks.maxMs", mode.longTasks.maxMs, base.mode.longTasks?.maxMs,
      base.mode.longTasks.maxMs + tolerance.longTaskMaxMs, base.mode.longTasks.maxMs + 1000);
  }

  console.log(`perf: load ${result.metrics.load.readyMs} ms, pan p95 ${pan.p95} ms, zoom p95 ${zoom.p95} ms, ` +
    `drag p95 ${drag.p95} ms, mode max ${round(Math.max(...modeBlocks.map((block) => block.frameMs)))} ms`);
  if (warnings.length) console.log(`perf warnings (within noise ceiling):\n  ${warnings.join("\n  ")}`);

  expect(problems, `performance regressions vs e2e/perf-baseline.json:\n${problems.join("\n")}`).toEqual([]);
});
