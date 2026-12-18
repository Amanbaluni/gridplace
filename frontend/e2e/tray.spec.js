import { expect, test } from "@playwright/test";
import { openBoard, openToolsPanel, watchErrors } from "./helpers.js";

// The handle's tools: one 340x340 panel above the handle, scaled down as a single square
// (never reflowed or scrolled) when the window is smaller than the panel plus its breathing
// gap. The four arrangement tiles are fixed seats, so choosing an arrangement never resizes
// the panel, and every overlay is absolute, so the handle's box never moves when the panel
// opens or closes.

const PANEL_ORDER = ["free", "grid", "sorted", "collage"];

const boxOf = (box) => ({ x: box.x, y: box.y, width: box.width, height: box.height });
const sameBox = (a, b) =>
  Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 &&
  Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;

test("the four tiles choose the arrangement and every tile keeps its box", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const panel = await openToolsPanel(page);
  const handle = page.locator('[data-testid="handle"]');
  const handleBox = boxOf(await handle.boundingBox());
  const panelBox = boxOf(await panel.boundingBox());

  await expect(panel).toHaveAttribute("data-arr", "free");
  await expect(page.locator('[data-testid="arts-btn"]')).toHaveAccessibleName(/^My arts, 32/);
  await expect(panel.locator(".tp-count")).toHaveText("32");

  const tileBoxes = {};
  for (const id of PANEL_ORDER) {
    tileBoxes[id] = boxOf(await page.locator(`[data-testid="mode-${id}"]`).boundingBox());
  }

  for (const id of PANEL_ORDER) {
    await page.locator(`[data-testid="mode-${id}"]`).click();
    await expect(panel).toHaveAttribute("data-arr", id);
    await expect(page.locator(".board")).toHaveClass(new RegExp(`\\bmode-${id}\\b`));
    for (const other of PANEL_ORDER) {
      await expect(page.locator(`[data-testid="mode-${other}"]`))
        .toHaveAttribute("aria-pressed", other === id ? "true" : "false");
    }
    // Nothing resizes or shifts: panel, tiles and handle keep the boxes they started with.
    expect(sameBox(boxOf(await panel.boundingBox()), panelBox), `panel box in ${id}`).toBe(true);
    expect(sameBox(boxOf(await handle.boundingBox()), handleBox), `handle box in ${id}`).toBe(true);
    for (const other of PANEL_ORDER) {
      const now = boxOf(await page.locator(`[data-testid="mode-${other}"]`).boundingBox());
      expect(sameBox(now, tileBoxes[other]), `${other} tile box while ${id} is chosen`).toBe(true);
    }
  }

  // Compare toggles its pressed state in place; the panel stays put.
  const compare = page.locator('[data-testid="compare-btn"]');
  await expect(compare).toHaveAttribute("aria-pressed", "false");
  await compare.click();
  await expect(compare).toHaveAttribute("aria-pressed", "true");

  // Back in Free, Tidy (the free setting) is a real commit, so Undo wakes up.
  await page.locator('[data-testid="mode-free"]').click();
  await page.locator('[data-testid="setting-btn"]').click();
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();

  // Files and Add open their dialogs above the still-open panel.
  await page.locator('[data-testid="files-btn"]').click();
  await expect(page.getByRole("dialog", { name: "Export or import" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Export or import" })).toHaveCount(0);
  await expect(panel).toHaveCSS("opacity", "1");
  await page.locator('[data-testid="add-btn"]').click();
  await expect(page.getByRole("dialog", { name: "Add art" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("the same panel on a phone and the handle never moves", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);
  const panel = page.locator('[data-testid="tools-panel"]');
  const handle = page.locator('[data-testid="handle"]');

  // The panel is out on this first visit; closing and reopening it must not move the handle.
  const handleBox = boxOf(await handle.boundingBox());
  await handle.click();
  await expect(panel).toHaveCSS("opacity", "0");
  expect(sameBox(boxOf(await handle.boundingBox()), handleBox), "handle box closed").toBe(true);

  await handle.click();
  await expect(panel).toHaveCSS("opacity", "1");
  expect(sameBox(boxOf(await handle.boundingBox()), handleBox), "handle box open").toBe(true);

  // The same 340x340 panel as on desktop, centred (25px to spare each side at 390), above the handle.
  const box = await panel.boundingBox();
  const left = box.x, right = 390 - (box.x + box.width);
  expect(Math.abs(left - right), `panel centred (${left}px left, ${right}px right)`).toBeLessThanOrEqual(1);
  expect(Math.abs(box.width - 340), "panel is 340px wide").toBeLessThanOrEqual(0.5);
  expect(Math.abs(box.height - 340), "panel is 340px tall").toBeLessThanOrEqual(0.5);
  expect(box.y + box.height, "panel sits above the handle").toBeLessThanOrEqual(handleBox.y + 1);

  // Tapping an arrangement tile moves the board and keeps the panel (and handle) where they were.
  await page.locator('[data-testid="mode-sorted"]').click();
  await expect(page.locator(".board")).toHaveClass(/mode-sorted/);
  await expect(page.locator('[data-testid="mode-sorted"]')).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toHaveCSS("opacity", "1");
  expect(sameBox(boxOf(await handle.boundingBox()), handleBox), "handle box after a tile tap").toBe(true);

  // A press on the board closes the panel again.
  await page.mouse.click(60, 200);
  await expect(panel).toHaveCSS("opacity", "0");
  expect(sameBox(boxOf(await handle.boundingBox()), handleBox), "handle box after a board press").toBe(true);
  expect(errors).toEqual([]);
});

test("the Compare tooltip anchors to the Compare button, not the panel", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await openToolsPanel(page);

  const compare = page.locator('[data-testid="compare-btn"]');
  // The tooltip rule centres on the containing block: without position:relative on the button the
  // tip floats above the whole panel. The anchor is the regression; the pseudo-element follows it.
  expect(await compare.evaluate((el) => getComputedStyle(el).position)).toBe("relative");
  await compare.hover();
  await expect.poll(() => compare.evaluate((el) => getComputedStyle(el, "::after").opacity)).toBe("1");
  expect(errors).toEqual([]);
});

test("at short heights the panel scales as one square with every band visible, nothing scrolling", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 640, height: 360 });
  await openBoard(page);
  const panel = await openToolsPanel(page);

  // The slot above the handle is 360 - 40 (handle band) = 320px tall; with the 12px breathing
  // gap the 340px design box scales to 308px, square, keeping the gap at the top.
  const panelBox = await panel.boundingBox();
  expect(Math.abs(panelBox.width - 308), `panel scales to 308px wide (${panelBox.width})`).toBeLessThanOrEqual(1.5);
  expect(Math.abs(panelBox.height - 308), `panel scales to 308px tall (${panelBox.height})`).toBeLessThanOrEqual(1.5);
  expect(panelBox.y, "the 12px breathing gap stays above the panel").toBeGreaterThanOrEqual(11);
  await page.locator('[data-testid="compare-btn"]').focus();
  const topBox = await page.locator(".tp-top").boundingBox();
  expect(topBox.y).toBeGreaterThanOrEqual(panelBox.y - 1);
  expect(topBox.y + topBox.height).toBeLessThanOrEqual(panelBox.y + panelBox.height + 1);
  const footBox = await page.locator('[data-testid="compare-btn"]').boundingBox();
  expect(footBox.y + footBox.height).toBeLessThanOrEqual(panelBox.y + panelBox.height + 1);
  // No scroll region anywhere in the panel: every band stays visible instead of scrolling.
  // (scrollWidth alone would false-positive on the Compare tooltip, which overflows visibly.)
  const scrollRegions = await page.evaluate(() => [...document.querySelectorAll(".tools-panel, .tools-panel *")]
    .filter((el) => ["auto", "scroll"].includes(getComputedStyle(el).overflowY))
    .map((el) => el.className));
  expect(scrollRegions, "no part of the scaled panel scrolls").toEqual([]);
  expect(errors).toEqual([]);
});

test("the handle reports both surfaces truthfully, and its hint lasts until a theme is picked", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const handle = page.locator('[data-testid="handle"]');

  // The PC pill is a real target: a thick bar, not a hairline.
  const pill = await page.locator(".handle-bar").boundingBox();
  expect(pill.height).toBeGreaterThanOrEqual(6);
  expect(pill.width).toBeGreaterThanOrEqual(36);

  await expect(handle).toHaveAttribute("aria-haspopup", "dialog");
  await expect(handle).toHaveAttribute("aria-controls", /theme-popover/);
  // First run with arts: the panel starts shown, and the handle truthfully says so.
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  await handle.click();
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".handle-hint")).toBeVisible();

  await page.keyboard.press("Alt+t");
  await expect(page.locator(".theme-popover")).toBeVisible();
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  await expect(handle).toHaveAccessibleName("Hide theme menu");
  await page.keyboard.press("Escape");
  await expect(page.locator(".theme-popover")).toBeHidden();
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  // A peek must not consume the teaching hint.
  await expect(page.locator(".handle-hint")).toBeVisible();

  await page.keyboard.press("Alt+t");
  await page.getByRole("button", { name: "Theme: Pixel" }).click();
  await expect(page.locator(".handle-hint")).toBeHidden();
  expect(errors).toEqual([]);
});

test("holding the handle still opens the theme popover instead of the panel", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const handle = page.locator('[data-testid="handle"]');
  const box = await handle.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForTimeout(750);   // past the 550ms hold
  await page.mouse.up();
  await expect(page.locator(".theme-popover")).toBeVisible();
  await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "0");

  // An outside press closes it again, and the long press never opened the panel.
  await page.mouse.click(100, 150);
  await expect(page.locator(".theme-popover")).toBeHidden();
  await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "0");
  expect(errors).toEqual([]);
});
