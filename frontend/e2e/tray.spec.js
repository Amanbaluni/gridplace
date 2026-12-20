import { test, expect } from "@playwright/test";
import { openBoard, openToolsPanel, watchErrors } from "./helpers.js";

// The new shell (UI overhaul): a visible app bar + floating arrangement dock.
// The dock is always available at rest (P toggles it); choosing an arrangement
// never moves the dock or the app bar, and the context strip follows the mode.

const boxOf = (b) =>
  b && { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };

test("dock and app bar are visible at rest, dock centred near the bottom", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const dock = page.locator('[data-testid="dock"]');
  await expect(dock).toBeVisible();
  await expect(page.locator('[data-testid="add-btn"]')).toBeVisible();
  await expect(page.locator('[data-testid="arts-btn"]')).toBeVisible();

  const box = boxOf(await dock.boundingBox());
  const vw = page.viewportSize().width;
  const vh = page.viewportSize().height;
  expect(Math.abs(box.x + box.width / 2 - vw / 2), "dock is horizontally centred").toBeLessThanOrEqual(2);
  expect(box.y + box.height, "dock sits near the bottom edge").toBeGreaterThan(vh - 40);
  expect(box.y + box.height, "dock sits above the bottom edge").toBeLessThanOrEqual(vh);

  for (const id of ["free", "grid", "sorted", "collage"]) {
    await expect(page.locator(`[data-testid="mode-${id}"]`)).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("choosing an arrangement keeps the dock where it was", async ({ page }) => {
  await openBoard(page);
  const dock = page.locator('[data-testid="dock"]');
  const before = boxOf(await dock.boundingBox());

  for (const id of ["grid", "sorted", "collage", "free"]) {
    await page.locator(`[data-testid="mode-${id}"]`).click();
    await expect(page.locator(`[data-testid="mode-${id}"]`)).toHaveAttribute("aria-checked", "true");
    expect(boxOf(await dock.boundingBox()), `dock box in ${id}`).toEqual(before);
  }
});

test("the context strip follows the arrangement", async ({ page }) => {
  await openBoard(page);
  await openToolsPanel(page);

  // Free (default fixture mode may differ; pick it explicitly): tidy action.
  await page.locator('[data-testid="mode-free"]').click();
  await expect(page.locator('[data-testid="setting-btn"]')).toBeVisible();

  // Grid: no setting.
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator('[data-testid="dock"]')).toContainText("no setting");

  // Sorted: sort segments, A–Z pressed by default.
  await page.locator('[data-testid="mode-sorted"]').click();
  await expect(page.locator('[data-testid="sort-name"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-testid="sort-size"]').click();
  await expect(page.locator('[data-testid="sort-size"]')).toHaveAttribute("aria-pressed", "true");

  // Collage: reshuffle + seed readout.
  await page.locator('[data-testid="mode-collage"]').click();
  await expect(page.locator('[data-testid="reshuffle-btn"]')).toBeVisible();
  await expect(page.locator('[data-testid="dock"]')).toContainText("seed");
});

test("P toggles the dock", async ({ page }) => {
  await openBoard(page);
  const dock = page.locator('[data-testid="dock"]');
  await expect(dock).toBeVisible();
  await page.keyboard.press("p");
  await expect(dock).toBeHidden();
  await page.keyboard.press("p");
  await expect(dock).toBeVisible();
});

test("compare toggle reports pressed state in the app bar", async ({ page }) => {
  await openBoard(page);
  const compare = page.locator('[data-testid="compare-btn"]');
  await expect(compare).toHaveAttribute("aria-pressed", "false");
  await compare.click();
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  await compare.click();
  await expect(compare).toHaveAttribute("aria-pressed", "false");
});

test("keyboard: 1-4 pick arrangements and the dock radio follows", async ({ page }) => {
  await openBoard(page);
  await page.locator('[data-testid="mode-free"]').click();
  await page.locator(".board").focus();
  await page.keyboard.press("2"); // MODE_IDS order: grid=1, sorted=2, collage=3, free=4
  await expect(page.locator('[data-testid="mode-sorted"]')).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("4"); // free
  await expect(page.locator('[data-testid="mode-free"]')).toHaveAttribute("aria-checked", "true");
});

test("dock arrow keys move the arrangement (radiogroup pattern)", async ({ page }) => {
  await openBoard(page);
  await page.locator('[data-testid="mode-free"]').click();
  await page.locator('[data-testid="mode-free"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('[data-testid="mode-grid"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-testid="mode-grid"]')).toBeFocused();
  await page.keyboard.press("Home");
  await expect(page.locator('[data-testid="mode-free"]')).toHaveAttribute("aria-checked", "true");
});
