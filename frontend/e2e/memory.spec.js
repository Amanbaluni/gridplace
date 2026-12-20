import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openEmptyBoard, openSeededBoard, watchErrors } from "./helpers.js";

// The whole-app memory meter and the import projection. Assertions are relationships (used drops,
// fits regardless of tier), never a specific tier limit: headless Chromium's reported
// deviceMemory is not ours to pin. 10 arts of 2000x2000 (40M px, the board cap) cost 225-273 MB
// on committed (display-only) pricing (H-04) — inside every tier (256-512 MB) on any device
// class, so the max-size cases hold everywhere; Compare tracks a subset of such a board
// (tests/tracker.mjs), which never blocks the board itself.

const bigArt = (i) => ({
  _id: `mem-big-${i}`, name: `big art ${i}`, tx: i * 2, ty: 0, px: 0, py: 0, width: 2000, height: 2000,
});
const bigBoard = (n) => ({ type: "gridplace-board", version: 1, arts: Array.from({ length: n }, (_, i) => bigArt(i)), layout: null, ratio: 2 });

function usedMB(text) {
  const match = text.match(/([\d.]+)\s*(MB|GB)/);
  return match[2] === "GB" ? Number(match[1]) * 1024 : Number(match[1]);
}

async function openPanel(page) {
  await page.getByRole("button", { name: "My arts" }).click();
  await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();
}

test("the meter shows used-of-limit and state in My arts, and drops when an art is deleted", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await openPanel(page);
  const meter = page.locator('[data-testid="my-arts-panel"] .memory');
  await expect(meter).toBeVisible();
  const beforeText = await meter.locator(".memory-value").innerText();
  expect(beforeText, "used of limit is written out").toMatch(/^\S+ (MB|GB) of \S+ (MB|GB)$/);
  await expect(meter.locator(".memory-state")).toHaveText(/Comfortable|Getting full|Almost full/);
  await expect(meter.locator("[role=\"progressbar\"]")).toHaveAttribute("aria-valuetext", /Comfortable|Getting full|Almost full/);
  const before = usedMB(beforeText);

  // The drawer defaults to A–Z, whose first row is a tiny art whose removal would not move the
  // rounded MB figure; delete the largest art instead so the drop is always visible.
  const largest = FIXTURE.arts.reduce((big, art) =>
    (art.width * art.height > big.width * big.height ? art : big), FIXTURE.arts[0]);
  await page.getByRole("button", { name: `Delete ${largest.name}` }).click();
  await expect.poll(async () => usedMB(await meter.locator(".memory-value").innerText())).toBeLessThan(before);
  await expect(page.locator('[data-testid="my-arts-panel"] li')).toHaveCount(FIXTURE.arts.length - 1);
  expect(errors).toEqual([]);
});

test("a max-size board loads within committed pricing and keeps every art", async ({ page }) => {
  const errors = watchErrors(page);
  await openSeededBoard(page, { board: bigBoard(10) });
  await expect(page.locator(".art-tile")).toHaveCount(10);

  await openPanel(page);
  // Committed (display-only) pricing fits the 40M-px cap on every tier (H-04): the state is a
  // fullness word, never "Over limit", and nothing is trimmed for a smaller device's sake.
  await expect(page.locator('[data-testid="my-arts-panel"] .memory-state')).toHaveText(/Comfortable|Getting full|Almost full/);
  await expect(page.locator('[data-testid="my-arts-panel"] .memory-free')).toContainText(/free$/);
  await expect(page.locator('[data-testid="my-arts-panel"] li')).toHaveCount(10, "no art is deleted for exceeding a smaller device's limit");
  expect(errors).toEqual([]);
});

test("a max-size import fits committed pricing, shows no warning, and imports", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);
  await expect(page.getByText("Pin your first art")).toBeVisible();

  await page.getByRole("button", { name: "Export or import board" }).click();
  await page.locator('[role="dialog"] input[type="file"]').setInputFiles({
    name: "gridplace-big-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(bigBoard(10))),
  });

  const dialog = page.getByRole("dialog", { name: "Restore backup" });
  await expect(dialog).toBeVisible();
  await expect(page.locator('[data-testid="upload-row"]')).toHaveCount(10);
  await expect(page.locator('[data-testid="upload-memory"]')).toBeVisible();
  await expect(page.locator('[data-testid="upload-memory"]')).toContainText("Memory after import");
  await expect(page.locator(".upload-memory-warning")).toHaveCount(0);
  const add = page.getByRole("button", { name: /^Add 10$/ });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.locator(".art-tile")).toHaveCount(10);
  expect(errors).toEqual([]);
});

test.describe("phone panel", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the meter is visible in the phone panel too", async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page);
    await page.getByTestId("arts-btn").tap();
    await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();
    await expect(page.locator('[data-testid="my-arts-panel"] .memory')).toBeVisible();
    await expect(page.locator('[data-testid="my-arts-panel"] .memory-value')).toContainText("of");
    expect(errors).toEqual([]);
  });
});
