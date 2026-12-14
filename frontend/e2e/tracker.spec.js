import { expect, test } from "@playwright/test";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

// Exercises the real change tracker against real browser canvases. The two source modules are served
// directly to the test page, so there is no dev server to start and no build to go stale. The
// question it answers: can the browser's own drawing / colour handling make two identical pictures
// look different, or hide a real change?
const FILES = {
  "/": { type: "text/html", body: "<!doctype html><meta charset=\"utf-8\"><title>tracker</title>" },
  "/changeTracker.js": { type: "text/javascript", file: "../src/utils/changeTracker.js" },
  "/workQueue.js": { type: "text/javascript", file: "../src/utils/workQueue.js" },
};

let server;
let origin;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const entry = FILES[new URL(request.url, "http://localhost").pathname];
    if (!entry) {
      response.writeHead(404).end();
      return;
    }
    const body = entry.file ? readFileSync(new URL(entry.file, import.meta.url)) : entry.body;
    response.writeHead(200, { "Content-Type": entry.type }).end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}/`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function runTracker(page) {
  return page.evaluate(async () => {
    const { createChangeTracker } = await import("/changeTracker.js");
    const { pendingWork } = await import("/workQueue.js");

    // Every queued comparison step has finished. `pendingWork` is the only reliable signal: a fixed
    // timeout would either hide a slow run or report "no change" before the comparison even started.
    const idle = async () => {
      const deadline = performance.now() + 20_000;
      while (pendingWork() > 0) {
        if (performance.now() > deadline) throw new Error("work queue did not drain");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };

    const W = 240, H = 160;
    const art = document.createElement("canvas");
    art.width = W;
    art.height = H;
    const ctx = art.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, W, H);
    gradient.addColorStop(0, "rgb(12, 200, 90)");
    gradient.addColorStop(0.5, "rgb(240, 30, 120)");
    gradient.addColorStop(1, "rgb(0, 90, 250)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "rgb(255, 255, 255)";
    for (let i = 0; i < 40; i++) ctx.fillRect((i * 37) % (W - 10), (i * 53) % (H - 10), 9, 7);

    // Does drawing the same picture 60 times produce byte-identical pixels? A separate canvas is the
    // destination; drawing a canvas onto itself after clearing would erase the source.
    const scratch = document.createElement("canvas");
    scratch.width = W;
    scratch.height = H;
    const scratchCtx = scratch.getContext("2d");
    const digest = (canvas) => {
      const data = canvas.getContext("2d").getImageData(0, 0, W, H).data;
      let hash = 2166136261;
      for (let i = 0; i < data.length; i += 7) hash = Math.imul(hash ^ data[i], 16777619);
      return (hash >>> 0).toString(16);
    };
    const hashes = new Set();
    for (let i = 0; i < 60; i++) {
      scratchCtx.clearRect(0, 0, W, H);
      scratchCtx.drawImage(art, 0, 0);
      hashes.add(digest(scratch));
    }

    const redPixels = (tracker) => {
      const overlay = tracker.overlay;
      const { data } = overlay.getContext("2d").getImageData(0, 0, overlay.width, overlay.height);
      let red = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 150) red++;
      return red;
    };

    const loaded = [{ x: 0, y: 0, w: W, h: H }];
    const willReadFrequently = [];

    // 1. The same picture arrives again and again, as on every 60 s refresh.
    const identical = createChangeTracker();
    willReadFrequently.push(identical.overlay.getContext("2d").getContextAttributes().willReadFrequently);
    identical.recordFrame(art, 1, loaded, []);
    await idle();
    for (let version = 2; version <= 41; version++) identical.recordFrame(art, version, loaded, []);
    await idle();
    const identicalRed = redPixels(identical);
    identical.dispose();

    // 2. A device shifting every channel by a pixel or two while decoding / drawing: still not a
    //    change (the noise level is 8), and a pixel-level read is what tells us so honestly.
    const jitter = document.createElement("canvas");
    jitter.width = W;
    jitter.height = H;
    const jitterCtx = jitter.getContext("2d", { willReadFrequently: true });
    jitterCtx.drawImage(art, 0, 0);
    const pixels = jitterCtx.getImageData(0, 0, W, H);
    let seed = 1234567;
    const wobble = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return ((seed >>> 16) % 5) - 2;
    };
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] += wobble();
      pixels.data[i + 1] += wobble();
      pixels.data[i + 2] += wobble();
    }
    jitterCtx.putImageData(pixels, 0, 0);

    const noisy = createChangeTracker();
    willReadFrequently.push(noisy.overlay.getContext("2d").getContextAttributes().willReadFrequently);
    noisy.recordFrame(art, 1, loaded, []);
    await idle();
    for (let version = 2; version <= 11; version++) noisy.recordFrame(jitter, version, loaded, []);
    await idle();
    const jitterRed = redPixels(noisy);

    // 3. A real edit, one step above the noise level: every pixel must be red. The edit is a 9-level
    //    darkening (not a lightening, which would clamp bright channels and shrink the difference).
    //    The clean picture is recorded again first, so the comparison is art -> art-9, not jittered
    //    art -> art-9.
    const edited = document.createElement("canvas");
    edited.width = W;
    edited.height = H;
    const editedCtx = edited.getContext("2d", { willReadFrequently: true });
    editedCtx.drawImage(art, 0, 0);
    const editPixels = editedCtx.getImageData(0, 0, W, H);
    for (let i = 0; i < editPixels.data.length; i += 4) {
      editPixels.data[i] -= 9;
      editPixels.data[i + 1] -= 9;
      editPixels.data[i + 2] -= 9;
    }
    editedCtx.putImageData(editPixels, 0, 0);
    noisy.recordFrame(art, 12, loaded, []);
    await idle();
    noisy.recordFrame(edited, 13, loaded, []);
    await idle();
    const changedRed = redPixels(noisy);
    const overlayFreed = { width: 0, height: 0 };
    noisy.dispose();
    overlayFreed.width = noisy.overlay.width;
    overlayFreed.height = noisy.overlay.height;

    return {
      width: W, height: H,
      distinctDrawHashes: hashes.size,
      identicalRed,
      jitterRed,
      changedRed,
      overlayFreed,
      willReadFrequently,
      queueLeft: pendingWork(),
    };
  });
}

function check(result) {
  expect(result.distinctDrawHashes, "identical draws produce identical pixels").toBe(1);
  expect(result.identicalRed, "41 identical frames add no red").toBe(0);
  expect(result.jitterRed, "a ±2 per-channel shift is below the noise level").toBe(0);
  expect(result.changedRed, "a +9 per-channel edit marks every pixel").toBe(result.width * result.height);
  expect(result.willReadFrequently, "comparison canvases stay on the CPU").toEqual([true, true]);
  expect(result.overlayFreed, "dispose frees the overlay").toEqual({ width: 0, height: 0 });
  expect(result.queueLeft).toBe(0);
}

test("identical frames and sub-pixel colour jitter never fake a change", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  check(await runTracker(page));
  expect(errors).toEqual([]);
});

// The smallest possible real edit: one pixel of a 2,000,999-pixel art (odd in both directions, so the
// halving folds have to keep a lone pixel that lands in a corner). One channel moves by 14, roughly the
// closest two wplace colours; the noise floor is 8, so it must be flagged.
test("one changed pixel in a 2-million-pixel art is found", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);

  const result = await page.evaluate(async () => {
    const { createChangeTracker } = await import("/changeTracker.js");
    const { pendingWork } = await import("/workQueue.js");
    const idle = async () => {
      const deadline = performance.now() + 20_000;
      while (pendingWork() > 0) {
        if (performance.now() > deadline) throw new Error("work queue did not drain");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };

    const W = 1999, H = 1001;   // 2,000,999 pixels
    const art = document.createElement("canvas");
    art.width = W;
    art.height = H;
    const ctx = art.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, W, H);
    gradient.addColorStop(0, "rgb(12, 200, 90)");
    gradient.addColorStop(0.5, "rgb(240, 30, 120)");
    gradient.addColorStop(1, "rgb(0, 90, 250)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);

    const X = W - 1, Y = H - 1;   // the far corner
    const changed = document.createElement("canvas");
    changed.width = W;
    changed.height = H;
    const changedCtx = changed.getContext("2d", { willReadFrequently: true });
    changedCtx.drawImage(art, 0, 0);
    const pixel = changedCtx.getImageData(X, Y, 1, 1);
    let channel = 0;
    for (let i = 1; i < 3; i++) if (pixel.data[i] < pixel.data[channel]) channel = i;
    pixel.data[channel] += 14;
    changedCtx.putImageData(pixel, X, Y);

    const tracker = createChangeTracker();
    const loaded = [{ x: 0, y: 0, w: W, h: H }];
    tracker.recordFrame(art, 1, loaded, []);
    await idle();
    tracker.recordFrame(changed, 2, loaded, []);
    await idle();

    const overlay = tracker.overlay;
    const { data } = overlay.getContext("2d").getImageData(0, 0, overlay.width, overlay.height);
    const points = [];
    for (let p = 0; p < data.length / 4; p++) {
      if (data[p * 4] > 150) points.push([p % overlay.width, Math.floor(p / overlay.width)]);
    }
    tracker.dispose();

    return { width: W, height: H, changedChannel: channel, count: points.length, points: points.slice(0, 4), queueLeft: pendingWork() };
  });

  expect(result.count, "exactly one pixel is marked").toBe(1);
  expect(result.points[0], "the marked pixel is the changed corner").toEqual([result.width - 1, result.height - 1]);
  expect(result.queueLeft).toBe(0);
  expect(errors).toEqual([]);
});

test.describe("mobile profile", () => {
  // High-DPR phone rendering; the tracker is resolution-independent, so the same answers must hold.
  test.use({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test("the same answers hold on a phone profile", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    check(await runTracker(page));
    expect(errors).toEqual([]);
  });
});
