import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openSecondTab, openToolsPanel, watchErrors } from "./helpers.js";

// Two tabs share one saved board. There is no merge: the newer revision wins, the tab it replaced is
// told which tab did it, and Undo brings its own version back (ADR-07).
test("a newer board from another tab is adopted with the tab's name and can be undone", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const tab2 = await openSecondTab(page);
  const errors2 = watchErrors(tab2);
  await expect(tab2.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await page.locator(".board").focus();   // Tab 1 is working on the board when the news arrives

  // Tab 2 empties the board. This is a real document change, so Tab 1 must notice it.
  await openToolsPanel(tab2);
  await tab2.getByRole("button", { name: "My arts" }).click();
  await tab2.getByRole("button", { name: "Delete all" }).click();
  await tab2.getByRole("alertdialog", { name: /delete all/i }).getByRole("button", { name: "Delete all", exact: true }).click();
  await expect(tab2.locator(".art-tile")).toHaveCount(0);

  await expect(page.locator(".art-tile")).toHaveCount(0);
  // A sticky prompt toast, not a dialog (5.4): it announces the replacement politely and offers the
  // undo without claiming focus it does not keep.
  const notice = page.locator(".toast");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Board replaced by Tab 2");
  await expect(notice).toContainText("Undo brings back this tab's version");
  // The announcement rides the toast's always-mounted live region, and focus stays where it was.
  await expect(page.locator('[role="status"]').filter({ hasText: "Board replaced by Tab 2" })).toContainText("Board replaced by Tab 2");
  await expect(page.locator(".board")).toBeFocused();

  // Undo is memory only and re-saves this tab's version, so the board comes back and stays saved.
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect(notice).toBeHidden();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).arts.length))
    .toBe(FIXTURE.arts.length);

  expect(errors).toEqual([]);
  expect(errors2).toEqual([]);
});

// Opening a tab on the same board must not show a replacement notice when nothing actually changed:
// the mount write bumps the revision but not the content.
test("a second tab that only opens the same board is adopted silently", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const tab2 = await openSecondTab(page);
  const errors2 = watchErrors(tab2);
  await expect(tab2.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  // the second tab has definitely saved (its mount write); give the message a moment to arrive
  await expect.poll(() => tab2.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).rev))
    .toBeGreaterThanOrEqual(2);

  await expect(page.locator(".toast").filter({ hasText: "Board replaced" })).toHaveCount(0);
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  // both tabs agree on one revision
  const revs = await Promise.all([page, tab2].map((p) => p.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).rev)));
  expect(revs[0]).toBe(revs[1]);

  expect(errors).toEqual([]);
  expect(errors2).toEqual([]);
});
