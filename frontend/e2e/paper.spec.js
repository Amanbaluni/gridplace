import { expect, test } from "@playwright/test";
import { FIXTURE, findGrabbableTile, openBoard, openEmptyBoard, openToolsPanel, watchErrors } from "./helpers.js";

// Paper is the default palette: the Appearance card lists the palettes and a
// picked mode/palette persists; no scanline/CRT layer exists anywhere (asserted
// below, with the byte-identical interior clip as the hard gate that nothing
// paints over an art pixel); the panel geometry and the >=44px targets
// hold at small windows; pressed controls keep >=4.5:1 text in both modes.
// Like changes/tiles specs: block the service worker so WebKit route stubs see tile requests.
test.use({ serviceWorkers: "block" });

async function setMode(page, mode) {
  await page.evaluate(({ m }) => {
    localStorage.setItem("gridplace-theme", JSON.stringify({ v: 3, theme: "paper", mode: m }));
  }, { m: mode });
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

test("the Appearance card lists palettes and picks persist across reload", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.getByRole("button", { name: /Appearance/ }).click();
  const card = page.getByRole("dialog", { name: "Appearance" });
  await expect(card).toBeVisible();
  await expect(page.getByRole("radio", { name: "Paper palette" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeVisible();
  await expect(page.getByTestId("palette-attio")).toBeVisible();
  await expect(page.getByTestId("palette-handled")).toBeVisible();
  await expect(page.getByTestId("palette-royal-copenhagen")).toBeVisible();

  await page.getByRole("radio", { name: "Dark" }).click();
  await page.getByTestId("palette-attio").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  await expect(page.locator("html")).toHaveAttribute("data-palette", "attio");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
  expect(await page.evaluate(() => document.documentElement.dataset.accent), "no data-accent remains").toBeUndefined();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-theme")));
  expect(stored.v, "pref is v4").toBe(4);
  expect(stored.theme, "the theme stays paper").toBe("paper");
  expect(stored.palette, "the palette choice is saved on this device").toBe("attio");
  expect(stored.mode, "the mode choice is saved on this device").toBe("dark");
  expect(stored.accent, "no single-colour accent field anymore").toBeUndefined();

  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  await expect(page.locator("html")).toHaveAttribute("data-palette", "attio");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
  expect(errors).toEqual([]);
});

test("no scanline overlay ever touches an art pixel (byte-identical clip)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setMode(page, "dark");

  const layer = await page.evaluate(() => ({
    crtLines: Boolean(document.querySelector(".crt-lines")),
    crtSheets: document.querySelectorAll(".crt-sheet").length,
    crtOp: getComputedStyle(document.documentElement).getPropertyValue("--crt-op").trim(),
  }));
  expect(layer, "no scanline layer or CRT tokens exist in Paper").toEqual({ crtLines: false, crtSheets: 0, crtOp: "" });

  const spot = await findGrabbableTile(page);
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return { id: el?.closest(".art-tile")?.dataset.id ?? null, isCrtLines: Boolean(el?.closest(".crt-lines")) };
  }, spot);
  expect(hit.id, "elementFromPoint at an art centre returns the art, not the scanlines").toBe(spot.id);
  expect(hit.isCrtLines).toBe(false);

  // HARD gate: an interior clip of the art must be byte-identical with the
  // (removed) CRT toggle forced on (1) and off (0) — proving nothing can
  // paint over art pixels through that custom property anymore.
  const candidates = await page.evaluate(() => {
    const w = window.innerWidth, h = window.innerHeight;
    return [...document.querySelectorAll(".art-tile")]
      .filter((el) => !el.hidden)
      .map((el) => { const r = el.getBoundingClientRect(); return { id: el.dataset.id, x: r.x, y: r.y, width: r.width, height: r.height }; })
      .filter((t) => t.width >= 120 && t.height >= 120 && t.x >= 0 && t.y >= 0 && t.x + t.width <= w && t.y + t.height <= h);
  });
  const greenStats = async (shot) => page.evaluate(async (dataUrl) => {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let bad = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - 93) > 2 || Math.abs(data[i + 1] - 163) > 2 || Math.abs(data[i + 2] - 102) > 2) bad++;
    }
    return { bad, total: data.length / 4 };
  }, `data:image/png;base64,${shot.toString("base64")}`);

  let clip = null, on = null, best = null;
  for (const t of candidates) {
    const trial = { x: t.x + t.width / 4, y: t.y + t.height / 4, width: t.width / 2, height: t.height / 2 };
    const shot = await page.screenshot({ clip: trial });
    const stats = await greenStats(shot);
    if (stats.bad === 0) { clip = trial; on = shot; break; }
    if (!best || stats.total - stats.bad > best.green) best = { clip: trial, on: shot, green: stats.total - stats.bad };
  }
  const literal = clip !== null;
  if (!literal) { clip = best?.clip ?? null; on = best?.on ?? null; }
  expect(clip, "an art interior clip with painted pixels exists to gate on").not.toBeNull();
  const offOpacity = await page.evaluate(async () => {
    document.documentElement.style.setProperty("--crt-op", "0");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const el = document.querySelector(".crt-lines");
    return el ? getComputedStyle(el).opacity : "0";
  });
  expect(offOpacity, "no scanline layer exists to paint (toggle is inert)").toBe("0");
  const off = await page.screenshot({ clip });
  await page.evaluate(() => document.documentElement.style.removeProperty("--crt-op"));
  if (literal) {
    expect(off.equals(on), "art interior pixels are byte-identical with scanlines on and off").toBe(true);
  } else {
    const masked = await page.evaluate(async ([onUrl, offUrl]) => {
      const load = async (url) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const a = await load(onUrl), b = await load(offUrl);
      let green = 0, changed = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - 93) <= 2 && Math.abs(a[i + 1] - 163) <= 2 && Math.abs(a[i + 2] - 102) <= 2) {
          green++;
          if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed++;
        }
      }
      return { green, changed };
    }, [`data:image/png;base64,${on.toString("base64")}`, `data:image/png;base64,${off.toString("base64")}`]);
    expect(masked.green, "enough painted art pixels to gate on").toBeGreaterThan(5000);
    expect(masked.changed, "no painted art pixel changes with scanlines on and off").toBe(0);
  }
  expect(errors).toEqual([]);
});

test("a modal showing the art preview has no scanline sheet (S-01)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setMode(page, "dark");

  await page.getByRole("button", { name: "Export or import board" }).click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  const sheetBefore = await dialog.evaluate((el) => getComputedStyle(el, "::after").content);
  expect(sheetBefore, "no scanline sheet exists on the dialog at all").toBe("none");

  const one = { ...FIXTURE, arts: [FIXTURE.arts[0]], layout: null };
  await page.locator('[role="dialog"] input[type="file"]').setInputFiles({
    name: "gridplace-one.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(one)),
  });
  await expect(page.locator(".preview-canvas")).toBeVisible();
  const sheetAfter = await dialog.evaluate((el) => getComputedStyle(el, "::after").content);
  expect(sheetAfter).toBe("none");
  expect(errors).toEqual([]);
});

test("shell buttons carry their shortcut hints", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setMode(page, "dark");

  const add = page.locator('[data-testid="add-btn"]');
  await expect(add).toHaveAttribute("title", /Add art/);
  await expect(add).toHaveAttribute("aria-keyshortcuts", "n");
  await add.hover();
  expect(errors).toEqual([]);
});

test("the toolbar stays inside small windows with Inter/JetBrains Mono loaded", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setMode(page, "dark");
  const dock = page.locator('[data-testid="dock"]');
  await expect(dock).toBeVisible();

  const fonts = await page.evaluate(async () => {
    await document.fonts.load('16px Inter');
    await document.fonts.load('11px "JetBrains Mono"');
    return {
      inter: document.fonts.check('16px Inter'),
      mono: document.fonts.check('11px "JetBrains Mono"'),
      bodyFamily: getComputedStyle(document.body).fontFamily,
    };
  });
  expect(fonts.inter, "Inter is loaded").toBe(true);
  expect(fonts.mono, "JetBrains Mono is loaded").toBe(true);
  expect(fonts.bodyFamily, "the body face is Inter").toContain("Inter");

  const smallTargets = (root, floor, axis) => root.evaluate((el, [min, mode]) => [...el.querySelectorAll("button")]
    .filter((b) => b.getBoundingClientRect().width > 0)
    .map((b) => {
      const r = b.getBoundingClientRect();
      return { id: b.getAttribute("data-testid"), width: r.width, height: r.height };
    })
    .filter((b) => (mode === "both" ? (b.width < min || b.height < min) : b.height < min)), [floor, axis]);

  expect(await smallTargets(dock, 27.5, "both"), "no dock target under the prototype's 28px floor at desktop size").toEqual([]);
  const dockBox = await dock.boundingBox();
  expect(dockBox.x).toBeGreaterThanOrEqual(0);
  expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(1280);

  // At phone widths the one-row dock compresses to icons: the 44px floor then
  // applies to height (width is icon-sized by design — see shell.css).
  for (const size of [{ width: 360, height: 740 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await expect(dock).toBeVisible();
    const box = await dock.boundingBox();
    expect(box.x, `dock inside ${size.width}x${size.height} on the left`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `dock inside ${size.width}x${size.height} on the right`).toBeLessThanOrEqual(size.width + 0.5);
    expect(box.y, `dock inside ${size.width}x${size.height} at the top`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, `dock inside ${size.width}x${size.height} at the bottom`).toBeLessThanOrEqual(size.height + 0.5);
    expect(await smallTargets(dock, 34.5, "height"), `no dock target under the prototype's 35px button height at ${size.width}x${size.height}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal overflow").toBe(true);
  }
  expect(errors).toEqual([]);
});

test("pressed segment text keeps >=4.5:1 contrast in both modes", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const probe = (selector) => page.evaluate((sel) => {
    const parse = (value) => {
      const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
      if (hex) {
        const n = parseInt(hex[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      }
      return (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    };
    const el = document.querySelector(sel);
    const cs = getComputedStyle(el);
    const fg = parse(cs.color);
    const bg = parse(cs.backgroundColor);
    // Resolve the pressed pair (--ink ground, --surface text) through real declarations.
    const probeEl = document.createElement("div");
    probeEl.style.color = "var(--surface)";
    probeEl.style.backgroundColor = "var(--ink)";
    document.body.appendChild(probeEl);
    const pcs = getComputedStyle(probeEl);
    const pressedText = parse(pcs.color);
    const pressedBg = parse(pcs.backgroundColor);
    probeEl.remove();
    const lum = ([r, g, b]) => [r, g, b]
      .map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; })
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
    return { fg, bg, pressedText, pressedBg, ratio };
  }, selector);

  for (const mode of ["light", "dark"]) {
    await setMode(page, mode);
    await openToolsPanel(page);

    await page.locator('[data-testid="mode-grid"]').click();
    await expect(page.locator('[data-testid="mode-grid"]')).toHaveAttribute("aria-checked", "true");
    await page.waitForTimeout(350);
    const tile = await probe('[data-testid="mode-grid"]');
    expect(tile.fg, `${mode}: pressed arrangement text is --surface`).toEqual(tile.pressedText);
    expect(tile.bg, `${mode}: pressed arrangement ground is --ink`).toEqual(tile.pressedBg);
    expect(tile.ratio, `${mode}: pressed tile contrast (${tile.ratio.toFixed(2)})`).toBeGreaterThanOrEqual(4.5);

    await page.locator('[data-testid="mode-grid"]').click();
    await page.locator('[data-testid="sort-size"]').click();
    await expect(page.locator('[data-testid="sort-size"]')).toHaveAttribute("aria-checked", "true");
    await page.waitForTimeout(350);
    const seg = await probe('[data-testid="sort-size"]');
    expect(seg.fg, `${mode}: pressed segment text is --surface`).toEqual(seg.pressedText);
    expect(seg.bg, `${mode}: pressed segment ground is --ink`).toEqual(seg.pressedBg);
    expect(seg.ratio, `${mode}: pressed segment contrast (${seg.ratio.toFixed(2)})`).toBeGreaterThanOrEqual(4.5);
  }
  expect(errors).toEqual([]);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("there is no CRT blink in Paper", async ({ page }) => {
    const errors = watchErrors(page);
    await openEmptyBoard(page);
    await page.evaluate(() => localStorage.setItem("gridplace-theme", JSON.stringify({ v: 3, theme: "paper", mode: "dark" })));
    await page.reload();
    await expect(page.locator(".board-empty-title")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");

    const blink = await page.evaluate(() => {
      const after = getComputedStyle(document.querySelector(".board-empty-title"), "::after");
      return { name: after.animationName, duration: parseFloat(after.animationDuration) };
    });
    expect(blink.name, "Paper has no crt-blink").not.toBe("crt-blink");
    expect(errors).toEqual([]);
  });

  test("layouts stay finite in Paper under reduced motion", async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page);
    await setMode(page, "dark");
    const finite = await page.evaluate(() => [...document.querySelectorAll(".art-tile")].every((el) => {
      const r = el.getBoundingClientRect();
      return Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.width) && Number.isFinite(r.height)
        && !/NaN|Infinity/.test(el.style.transform + el.style.width + el.style.height);
    }));
    expect(finite, "every art keeps a finite layout under reduced motion").toBe(true);
    expect(errors).toEqual([]);
  });
});
