import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openEmptyBoard, openSeededBoard, watchErrors } from "./helpers.js";

// The whole-app memory meter and the import block. Assertions are relationships (used drops,
// over-limit regardless of tier), never a specific tier limit: headless Chromium's reported
// deviceMemory is not ours to pin. 10 arts of 2000x2000 (40M px, the board cap) project to
// ~575 MB, over every tier (256-512 MB), so the over-limit cases hold on any device class.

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
  await expect(page.locator(".panel")).toHaveClass(/open/);
}

test("the meter shows used-of-limit and state in My arts, and drops when an art is deleted", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await openPanel(page);
  const meter = page.locator(".panel .memory");
  await expect(meter).toBeVisible();
  const beforeText = await meter.locator(".memory-value").innerText();
  expect(beforeText, "used of limit is written out").toMatch(/^\S+ (MB|GB) of \S+ (MB|GB)$/);
  await expect(meter.locator(".memory-state")).toHaveText(/Comfortable|Getting full|Almost full/);
  await expect(meter.locator("progress")).toHaveAttribute("aria-valuetext", /Comfortable|Getting full|Almost full/);
  const before = usedMB(beforeText);

  await page.locator(".panel li .icon-btn.danger").first().click();
  await expect.poll(async () => usedMB(await meter.locator(".memory-value").innerText())).toBeLessThan(before);
  await expect(page.locator(".panel li")).toHaveCount(FIXTURE.arts.length - 1);
  expect(errors).toEqual([]);
});

test("a loaded over-limit board shows Over limit and keeps every art", async ({ page }) => {
  const errors = watchErrors(page);
  await openSeededBoard(page, { board: bigBoard(10) });
  await expect(page.locator(".art-tile")).toHaveCount(10);

  await openPanel(page);
  await expect(page.locator(".panel .memory-state")).toHaveText("Over limit");
  await expect(page.locator(".panel .memory-free")).toContainText("over the limit");
  await expect(page.locator(".panel li")).toHaveCount(10, "no art is deleted for exceeding a smaller device's limit");
  expect(errors).toEqual([]);
});

test("an over-limit import blocks Add with a warning, and removing rows unlocks it", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);
  await expect(page.locator(".board-empty")).toBeVisible();

  await page.locator(".dock-handle").hover();
  await page.getByRole("button", { name: "Export or import board" }).click();
  await page.locator('.modal input[type="file"]').setInputFiles({
    name: "gridplace-big-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(bigBoard(10))),
  });

  const dialog = page.getByRole("dialog", { name: "Restore backup" });
  await expect(dialog).toBeVisible();
  await expect(page.locator(".upload-row")).toHaveCount(10);
  await expect(page.locator(".upload-memory")).toBeVisible();
  await expect(page.locator(".upload-memory")).toContainText("Memory after import");
  await expect(page.locator(".upload-memory-warning")).toBeVisible();
  await expect(page.locator(".upload-memory-warning")).toContainText("over");
  // The button's name counts the remaining rows, so re-query it rather than holding one locator.
  const add = () => page.getByRole("button", { name: /^Add \d+$/ });
  await expect(add()).toBeDisabled();

  // Removing rows recomputes the projection; keep removing until the whole remaining list fits.
  for (let removed = 0; removed < 8; removed++) {
    if (!(await add().isDisabled())) break;
    await page.locator(".upload-row .icon-btn").first().click();
    await page.waitForTimeout(150);
  }
  await expect(add()).toBeEnabled();
  await expect(page.locator(".upload-memory-warning")).toHaveCount(0);
  // Nothing was imported while blocked.
  await expect(page.locator(".art-tile")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe("phone sheet", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the meter is visible in the phone sheet too", async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page);
    await page.getByRole("button", { name: "My arts" }).tap();
    await expect(page.locator(".panel")).toHaveClass(/open/);
    await expect(page.locator(".panel .memory")).toBeVisible();
    await expect(page.locator(".panel .memory-value")).toContainText("of");
    expect(errors).toEqual([]);
  });
});
