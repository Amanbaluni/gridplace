import { expect, test } from "@playwright/test";
import { FIXTURE, findGrabbableTile, openBoard, openEmptyBoard, tileStyle, watchErrors } from "./helpers.js";

const COUNT = FIXTURE.arts.length;

test("restores the real board from a backup file", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);
  await expect(page.locator(".board-empty")).toBeVisible();

  // The dock hides itself; moving the mouse to the bottom edge brings it back.
  await page.locator(".dock-handle").hover();
  await page.getByRole("button", { name: "Export or import board" }).click();
  await page.locator('.modal input[type="file"]').setInputFiles({
    name: "gridplace-board-2026-12-11.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(FIXTURE)),
  });

  await expect(page.getByRole("dialog", { name: "Restore backup" })).toBeVisible();
  await expect(page.locator(".upload-row")).toHaveCount(COUNT);
  await page.getByRole("button", { name: `Add ${COUNT}` }).click();

  await expect(page.locator(".art-tile")).toHaveCount(COUNT);
  await expect(page.locator(".upload-row")).toHaveCount(0);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")));
  expect(saved.arts).toHaveLength(COUNT);
  expect(saved.ratio).toBeCloseTo(FIXTURE.ratio, 6);
  expect(saved.layout).not.toBeNull();
  expect(errors).toEqual([]);
});

test("dragging an art changes the free layout and undo asks before leaving it", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).layout);
  const spot = await findGrabbableTile(page);
  const was = await tileStyle(page, spot.id);

  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 160, spot.y + 110, { steps: 12 });
  await page.mouse.up();

  await expect(page.getByRole("button", { name: /^Undo/ })).toBeEnabled();
  const now = await tileStyle(page, spot.id);
  expect(now.transform).not.toBe(was.transform);
  await expect.poll(() =>
    page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).layout),
  ).not.toEqual(before);

  // Another arrangement doesn't show the free layout, so undoing a move in it has to ask first.
  await page.keyboard.press("m");
  await expect(page.locator(".board")).toHaveClass(/mode-grid/);
  await page.keyboard.press("Control+z");

  const prompt = page.locator(".undo-prompt.open");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Go to free layout?");

  // Esc closes only the question: the grid stays, the board stays, and the page is not left.
  await page.keyboard.press("Escape");
  await expect(prompt).toHaveCount(0);
  await expect(page.locator(".board")).toHaveClass(/mode-grid/);
  await expect(page.locator(".art-tile")).toHaveCount(COUNT);
  await expect(page).toHaveURL(/\/$/);

  // Back in the free layout the same undo can run, and it puts the art back.
  await page.keyboard.press("4");
  await expect(page.locator(".board")).toHaveClass(/mode-free/);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".toast")).toContainText("Undid: Move / resize");
  await expect(page.locator(".undo-prompt.open")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("resizing from a corner updates the saved layout", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const spot = await findGrabbableTile(page);
  await page.mouse.move(spot.x, spot.y);   // hovering shows the corner grips
  const handle = page.locator('.resize-handle[data-corner="br"].on');
  await expect(handle).toBeVisible();
  const grip = await handle.boundingBox();
  expect(grip).not.toBeNull();

  const was = await tileStyle(page, spot.id);
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 90, grip.y + grip.height / 2 + 70, { steps: 12 });
  await page.mouse.up();

  await expect(page.getByRole("button", { name: /^Undo/ })).toBeEnabled();
  const now = await tileStyle(page, spot.id);
  expect(now.width).not.toBe(was.width);
  expect(errors).toEqual([]);
});

test("keyboard zoom goes in with Enter and out with Esc", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("Tab");     // first art in reading order
  await page.keyboard.press("Enter");   // zoom to it

  // The name flashes for 1.5 s from the moment Enter is pressed, so check it before the slower
  // zoom assertions (the badge only shows the final percentage once the glide has started).
  await expect(page.locator(".name-flash.on")).not.toHaveCount(0);
  await expect(page.locator(".name-flash")).toHaveText(/\S/);
  await expect(page.locator(".zoom-reset")).toHaveText(/%$/);
  await expect(page.locator(".board")).toHaveAttribute("data-focus", "");

  await page.keyboard.press("Escape");
  await expect(page.locator(".zoom-reset")).toHaveText("");
  await expect.poll(() => page.evaluate(() => document.querySelector(".board").hasAttribute("data-focus"))).toBe(false);
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

test("Changes mounts an overlay per art and takes them away again", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: "Highlight recent changes" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".change-layer")).toHaveCount(COUNT);
  await expect(page.locator(".toast")).toContainText("Red shows pixels changed");

  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: "Highlight recent changes" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".change-layer")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a reload does not leave a phantom Back layer behind", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("l");
  await expect(page.locator(".panel")).toHaveClass(/open/);
  expect(await page.evaluate(() => history.state)).toEqual({ gridplace: "back-guard" });

  // The panel is gone after a reload, so its history guard must not swallow the first Back press.
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(COUNT);
  await expect.poll(() => page.evaluate(() => history.state)).toBeNull();
  expect(errors).toEqual([]);
});

test("a portrait screen suggests the one-click fit, and the chip does it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);

  // The saved free layout was made for a wide window, so it fills only a slice of a tall one.
  await expect(page.locator(".toast")).toContainText(/fills \d+% of this screen/);

  const chip = page.locator(".tidy-chip");
  await expect(chip).toContainText(/Fit \d+%/);
  await page.locator(".dock-handle").hover();
  await chip.click();

  await expect(chip).toContainText("Tidy");
  await expect(page.getByRole("button", { name: /^Undo/ })).toBeEnabled();
  expect(errors).toEqual([]);
});
