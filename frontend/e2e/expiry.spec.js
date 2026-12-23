import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openSeededBoard, watchErrors } from "./helpers.js";

const DAY = 86_400_000;

// The saved board is kept for 30 days. A visit inside the last five days warns and offers Export; a
// visit after the deadline clears the board and says why, so nothing disappears without an explanation.
test("a board with five days left warns on load and offers Export", async ({ page }) => {
  const errors = watchErrors(page);
  await openSeededBoard(page, { board: FIXTURE, expiresAt: Date.now() + 5 * DAY });

  const banner = page.locator(".toast");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("cleared in 5 days");
  await expect(banner.getByRole("button", { name: "Export" })).toBeVisible();

  const downloading = page.waitForEvent("download");
  await banner.getByRole("button", { name: "Export" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^gridplace-board-\d{4}-\d{2}-\d{2}\.json$/);

  // dismissing hides the warning without touching the board (re-warn on reload only)
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toBeHidden();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  expect(errors).toEqual([]);
});

test("one day left warns with the singular day", async ({ page }) => {
  await openSeededBoard(page, { board: FIXTURE, expiresAt: Date.now() + DAY });
  await expect(page.locator(".toast")).toContainText("cleared in 1 day");
});

test("six days left does not warn yet", async ({ page }) => {
  await openSeededBoard(page, { board: FIXTURE, expiresAt: Date.now() + 6 * DAY });
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect(page.locator(".toast").filter({ hasText: "cleared in" })).toHaveCount(0);
});

test("a visit after the deadline clears the board and says why", async ({ page }) => {
  const errors = watchErrors(page);
  await openSeededBoard(page, { board: FIXTURE, expiresAt: Date.now() - 1000 });

  await expect(page.locator(".toast")).toContainText("cleared after 30 days without a visit");
  await expect(page.locator(".art-tile")).toHaveCount(0);
  // the cleared board is replaced by an empty one at once, with a fresh deadline
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).arts.length)).toBe(0);
  expect(await page.evaluate(() => Number(localStorage.getItem("gridplace-expires")) > Date.now())).toBe(true);
  expect(errors).toEqual([]);
});

// If the device sleeps past the deadline with the page still open, the board is wiped and the page
// reloads empty with the same explanation, instead of quietly reviving an expired board.
test("a page that sleeps past the deadline reloads empty and explains", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.evaluate(() => {
    const realNow = Date.now;
    Date.now = () => realNow() + 31 * 86_400_000;
    document.dispatchEvent(new Event("visibilitychange"));
  }).catch(() => { /* the reload can tear down the evaluation */ });

  await expect(page.locator(".toast")).toContainText("cleared after 30 days without a visit");
  await expect(page.locator(".art-tile")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).arts.length)).toBe(0);
  expect(errors).toEqual([]);
});
