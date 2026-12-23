import { test, expect } from "@playwright/test";
import { openBoard, openToolsPanel, watchErrors } from "./helpers.js";

// The prototype shell: a docked sidebar + a fixed-height board toolbar row
// above the canvas (no app bar, no floating dock). The toolbar is always
// available at rest (P toggles it); choosing an arrangement never moves or
// resizes the toolbar, and the context strip follows the mode.

const boxOf = (b) =>
  b && { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };

test("toolbar and sidebar are visible at rest, toolbar tops the board column", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const dock = page.locator('[data-testid="dock"]');
  await expect(dock).toBeVisible();
  await expect(page.locator('[data-testid="add-btn"]')).toBeVisible();
  await expect(page.locator('[data-testid="arts-btn"]')).toBeVisible();
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("header")).toHaveCount(0);

  const box = boxOf(await dock.boundingBox());
  const sidebar = boxOf(await page.locator("#sidebar").boundingBox());
  expect(box.y, "the toolbar is the top row of the board column").toBeLessThanOrEqual(2);
  expect(box.x, "the toolbar starts after the sidebar").toBeGreaterThanOrEqual(sidebar.x + sidebar.width - 1);
  expect(box.x + box.width, "the toolbar ends at the inspector").toBeGreaterThan(page.viewportSize().width - 330);

  for (const id of ["free", "grid", "collage"]) {
    await expect(page.locator(`[data-testid="mode-${id}"]`)).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("choosing an arrangement keeps the dock where it was", async ({ page }) => {
  await openBoard(page);
  const dock = page.locator('[data-testid="dock"]');
  const before = boxOf(await dock.boundingBox());

  for (const id of ["grid", "collage", "free"]) {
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

  // Grid (Sorted merged in): the sort radiogroup, A–Z checked by default.
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator('[data-testid="sort-name"]')).toHaveAttribute("aria-checked", "true");
  await page.locator('[data-testid="sort-size"]').click();
  await expect(page.locator('[data-testid="sort-size"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-testid="sort-name"]')).toHaveAttribute("aria-checked", "false");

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

test("compare toggle reports pressed state in the sidebar", async ({ page }) => {
  await openBoard(page);
  const compare = page.locator('[data-testid="compare-btn"]');
  await expect(compare).toHaveAttribute("aria-pressed", "false");
  await compare.click();
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  await compare.click();
  await expect(compare).toHaveAttribute("aria-pressed", "false");
});

test("keyboard: 1-3 pick arrangements and the dock radio follows", async ({ page }) => {
  await openBoard(page);
  await page.locator('[data-testid="mode-free"]').click();
  await page.locator(".board").focus();
  await page.keyboard.press("2"); // prototype order: free=1, grid=2, collage=3
  await expect(page.locator('[data-testid="mode-grid"]')).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("1"); // free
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
