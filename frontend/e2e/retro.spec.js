import { expect, test } from "@playwright/test";
import { FIXTURE, findGrabbableTile, openBoard, openEmptyBoard, openToolsPanel, watchErrors } from "./helpers.js";

// Retro CRT (5th theme): selectable from the handle popover and persisted; the CRT scanline
// sheet paints the board background and the chrome text but NEVER an art (the byte-identical
// interior clip below is the hard gate); the panel geometry and the >=44px targets hold with
// VT323 active; pressed controls keep --accent-ink text in both modes.
// Like changes/tiles specs: block the service worker so WebKit route stubs see tile requests.
test.use({ serviceWorkers: "block" });

async function setTheme(page, theme, mode) {
  await page.evaluate(({ t, m }) => {
    localStorage.setItem("gridplace-theme", JSON.stringify({ v: 1, theme: t, mode: m }));
  }, { t: theme, m: mode });
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator("html")).toHaveAttribute("data-mode", mode);
}

async function openThemePopover(page) {
  const handle = page.locator('[data-testid="handle"]');
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(750);   // past the 550ms hold
  await page.mouse.up();
  await expect(page.locator(".theme-popover")).toBeVisible();
}

async function closePanelIfOpen(page) {
  const panel = page.locator('[data-testid="tools-panel"]');
  if ((await panel.evaluate((el) => getComputedStyle(el).opacity).catch(() => "0")) === "1") {
    await page.locator('[data-testid="handle"]').click();
    await expect(panel).toHaveCSS("opacity", "0");
  }
}

test("the 5th popover row selects Retro CRT and it persists across reload", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await openThemePopover(page);
  const rows = page.locator(".theme-row");
  await expect(rows).toHaveCount(5);
  const retroRow = page.getByRole("button", { name: "Theme: Retro CRT" });
  await expect(retroRow).toBeVisible();
  await expect(retroRow).toHaveAttribute("data-row-theme", "retro");
  const rowBox = await retroRow.boundingBox();
  expect(rowBox.height, "popover rows stay >=44px tall").toBeGreaterThanOrEqual(43.5);

  await retroRow.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "retro");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-theme")));
  expect(stored.theme, "the choice is saved on this device").toBe("retro");

  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "retro");
  expect(errors).toEqual([]);
});

test("scanlines lie under the arts and never touch an art pixel (byte-identical clip)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setTheme(page, "retro", "dark");
  await closePanelIfOpen(page);

  const layer = await page.evaluate(() => {
    const el = document.querySelector(".crt-lines");
    const view = document.querySelector(".board-view");
    return {
      exists: Boolean(el),
      ariaHidden: el?.getAttribute("aria-hidden"),
      pointerEvents: el && getComputedStyle(el).pointerEvents,
      zIndex: el && getComputedStyle(el).zIndex,
      opacity: el && getComputedStyle(el).opacity,
      viewZIndex: view && getComputedStyle(view).zIndex,
      crtOp: getComputedStyle(document.documentElement).getPropertyValue("--crt-op").trim(),
    };
  });
  expect(layer, "the board scanline layer is a non-interactive underlay in retro").toMatchObject({
    exists: true, ariaHidden: "true", pointerEvents: "none", zIndex: "0", opacity: "1", viewZIndex: "1", crtOp: "1",
  });

  const spot = await findGrabbableTile(page);
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return { id: el?.closest(".art-tile")?.dataset.id ?? null, isCrtLines: Boolean(el?.closest(".crt-lines")) };
  }, spot);
  expect(hit.id, "elementFromPoint at an art centre returns the art, not the scanlines").toBe(spot.id);
  expect(hit.isCrtLines).toBe(false);

  // HARD gate: an interior clip of the art must be byte-identical with the scanlines on (1)
  // and off (0). The toggle is proved to take effect by the layer's computed opacity.
  // The clip must first be proved fully opaque art: some stub-tile canvases have
  // transparent holes (seen in WebKit), where the board scanlines legitimately show
  // through, so candidates are tried until one's interior clip is solid stub green.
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
    return getComputedStyle(document.querySelector(".crt-lines")).opacity;
  });
  expect(offOpacity, "the --crt-op toggle really paints nothing now").toBe("0");
  const off = await page.screenshot({ clip });
  await page.evaluate(() => document.documentElement.style.removeProperty("--crt-op"));
  if (literal) {
    expect(off.equals(on), "art interior pixels are byte-identical with scanlines on and off").toBe(true);
  } else {
    // No fully opaque interior exists in this engine (WebKit stub-tile canvases have
    // transparent holes, where the board — scanlines included — correctly shows
    // through). The gate then compares only the painted art pixels: every stub-green
    // pixel in the "on" clip must be identical in the "off" clip.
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

test("a modal showing the art preview drops its scanline sheet (S-01)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setTheme(page, "retro", "dark");

  await openToolsPanel(page);
  await page.getByRole("button", { name: "Export or import board" }).click();
  const dialog = page.locator(".modal");
  await expect(dialog).toBeVisible();
  const sheetBefore = await dialog.evaluate((el) => getComputedStyle(el, "::after").content);
  expect(sheetBefore).not.toBe("none");

  // One-art backup: the picker shows that art's preview canvas inside the modal.
  const one = { ...FIXTURE, arts: [FIXTURE.arts[0]], layout: null };
  await page.locator('.modal input[type="file"]').setInputFiles({
    name: "gridplace-one.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(one)),
  });
  await expect(page.locator(".preview-canvas")).toBeVisible();
  const sheetAfter = await dialog.evaluate((el) => getComputedStyle(el, "::after").content);
  expect(sheetAfter).toBe("none");
  expect(errors).toEqual([]);
});

test("tooltips still work in retro (the sheet did not steal [data-tip]::after)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setTheme(page, "retro", "dark");
  await openToolsPanel(page);

  const add = page.locator('[data-testid="add-btn"]');
  await expect(add).toHaveAttribute("data-tip", /Add art/);
  await add.hover();
  await expect.poll(() => page.evaluate(() => {
    const el = document.querySelector('[data-testid="add-btn"]');
    const after = getComputedStyle(el, "::after");
    return { content: after.content, opacity: after.opacity };
  })).toMatchObject({ content: expect.stringContaining("Add art"), opacity: "1" });
  expect(errors).toEqual([]);
});

test("panel is 340x340 unscaled, then scales as one square at 320x640 and 844x390 with VT323", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setTheme(page, "retro", "dark");
  const panel = await openToolsPanel(page);

  const panelBox = await panel.boundingBox();
  expect(Math.abs(panelBox.width - 340), "panel is 340px wide at desktop width").toBeLessThanOrEqual(0.5);
  expect(Math.abs(panelBox.height - 340), "panel is 340px tall at desktop height").toBeLessThanOrEqual(0.5);

  // Targets under `min` px. Unscaled the panel keeps the 44px rule (min 43.5); once the whole
  // panel scales down, targets shrink with it and the floor is WCAG 2.5.8's 24px (min 23.5).
  const smallTargets = (min) => panel.evaluate((root, floor) => [...root.querySelectorAll("button")]
    .filter((el) => {
      const strip = el.closest(".tp-strip");
      return el.getBoundingClientRect().width > 0 && (!strip || getComputedStyle(strip).display !== "none");
    })
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute("data-testid"), width: r.width, height: r.height };
    })
    .filter((b) => b.width < floor || b.height < floor), min);

  const fonts = await page.evaluate(async () => {
    await document.fonts.load('14px VT323');
    await document.fonts.load('11px "Press Start 2P"');
    return {
      vt323: document.fonts.check('14px VT323'),
      pressStart: document.fonts.check('11px "Press Start 2P"'),
      cellFamily: getComputedStyle(document.querySelector(".tp-cell")).fontFamily,
      modeFamily: getComputedStyle(document.querySelector(".tp-mode")).fontFamily,
    };
  });
  expect(fonts.vt323, "VT323 is loaded").toBe(true);
  expect(fonts.pressStart, "Press Start 2P is loaded").toBe(true);
  expect(fonts.cellFamily, "tp-cell labels are VT323 (the documented 320px deviation, not Press Start)").toContain("VT323");
  expect(fonts.modeFamily, "arrangement tiles are Press Start 2P").toContain("Press Start 2P");
  expect(await smallTargets(43.5), "no panel target under 44px at desktop size").toEqual([]);

  await page.setViewportSize({ width: 320, height: 640 });
  await expect.poll(async () => (await panel.boundingBox()).width).toBeLessThanOrEqual(296.5);
  const narrowBox = await panel.boundingBox();
  expect(Math.abs(narrowBox.width - narrowBox.height), "the panel stays square at 320x640").toBeLessThanOrEqual(1.5);
  expect(narrowBox.x, "the panel starts inside the 320px window").toBeGreaterThanOrEqual(0);
  expect(narrowBox.x + narrowBox.width, "the panel ends inside the 320px window").toBeLessThanOrEqual(320);
  expect(await smallTargets(23.5), "no scaled target under 24px at 320x640").toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal overflow at 320px").toBe(true);

  await page.setViewportSize({ width: 844, height: 390 });
  // Slot above the handle: 390 - 40 = 350px, minus the 12px breathing gap: a 338px square.
  await expect.poll(async () => Math.abs((await panel.boundingBox()).width - 338)).toBeLessThanOrEqual(1.5);
  const shortBox = await panel.boundingBox();
  expect(Math.abs(shortBox.width - shortBox.height), "the panel stays square at 844x390").toBeLessThanOrEqual(1.5);
  expect(shortBox.y, "the breathing gap stays above the panel at 844x390").toBeGreaterThanOrEqual(11);
  expect(await smallTargets(23.5), "no scaled target under 24px at 844x390").toEqual([]);
  expect(errors).toEqual([]);
});

test("pressed tile and segment text is --accent-ink at >=4.5:1 in both modes", async ({ page }) => {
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
    // Resolve the token through a real declaration (root getPropertyValue returns "" here).
    const probeEl = document.createElement("div");
    probeEl.style.color = "var(--accent-ink)";
    document.body.appendChild(probeEl);
    const ink = parse(getComputedStyle(probeEl).color);
    probeEl.remove();
    const lum = ([r, g, b]) => [r, g, b]
      .map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; })
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
    return { fg, bg, ink, ratio };
  }, selector);

  for (const mode of ["light", "dark"]) {
    await setTheme(page, "retro", mode);
    await openToolsPanel(page);

    await page.locator('[data-testid="mode-grid"]').click();
    await expect(page.locator('[data-testid="mode-grid"]')).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(350);   // past the stepped press transition (60ms steps(3))
    const tile = await probe('[data-testid="mode-grid"]');
    expect(tile.fg, `${mode}: pressed arrangement tile text is --accent-ink`).toEqual(tile.ink);
    expect(tile.ratio, `${mode}: pressed tile contrast (${tile.ratio.toFixed(2)})`).toBeGreaterThanOrEqual(4.5);

    await page.locator('[data-testid="mode-sorted"]').click();
    await page.locator('[data-testid="sort-size"]').click();
    await expect(page.locator('[data-testid="sort-size"]')).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(350);
    const seg = await probe('[data-testid="sort-size"]');
    expect(seg.fg, `${mode}: pressed segment text is --accent-ink`).toEqual(seg.ink);
    expect(seg.ratio, `${mode}: pressed segment contrast (${seg.ratio.toFixed(2)})`).toBeGreaterThanOrEqual(4.5);
  }
  expect(errors).toEqual([]);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the CRT blink is static in retro", async ({ page }) => {
    const errors = watchErrors(page);
    await openEmptyBoard(page);
    await page.evaluate(() => localStorage.setItem("gridplace-theme", JSON.stringify({ v: 1, theme: "retro", mode: "dark" })));
    await page.reload();
    await expect(page.locator(".board-empty .wordmark")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "retro");

    const blink = await page.evaluate(() => {
      const after = getComputedStyle(document.querySelector(".board-empty .wordmark"), "::after");
      return { name: after.animationName, duration: parseFloat(after.animationDuration), iteration: after.animationIterationCount };
    });
    expect(blink.name).toBe("crt-blink");
    expect(blink.duration, "the blink is flattened to the 1ms reduced-motion budget").toBeLessThanOrEqual(0.0015);
    expect(blink.iteration, "and does not repeat").toBe("1");
    expect(errors).toEqual([]);
  });

  test("layouts stay finite in retro under reduced motion", async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page);
    await setTheme(page, "retro", "dark");
    const finite = await page.evaluate(() => [...document.querySelectorAll(".art-tile")].every((el) => {
      const r = el.getBoundingClientRect();
      return Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.width) && Number.isFinite(r.height)
        && !/NaN|Infinity/.test(el.style.transform + el.style.width + el.style.height);
    }));
    expect(finite, "every art keeps a finite layout under reduced motion").toBe(true);
    expect(errors).toEqual([]);
  });
});
