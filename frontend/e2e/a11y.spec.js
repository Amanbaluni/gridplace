import { expect, test } from "@playwright/test";
import { openBoard, watchErrors } from "./helpers.js";

// Phase 6 — the board is a listbox, a keyboard can add/delete/undo, and prompts take focus and
// give it back instead of leaving it on the page behind them.

test("the board announces the selected art while the keyboard moves", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await expect(page.getByRole("listbox", { name: "Board" })).toBeVisible();
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");   // first art in reading order

  const board = page.locator(".board");
  const first = await board.getAttribute("aria-activedescendant");
  expect(first).toMatch(/^art-/);
  await expect(page.locator(`[id="${first}"]`)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("option").first()).toHaveAttribute("aria-label", /, \d+ by \d+ pixels$/);

  await page.keyboard.press("ArrowRight");
  const second = await board.getAttribute("aria-activedescendant");
  expect(second).toMatch(/^art-/);
  expect(second).not.toBe(first);
  await expect(page.locator(`[id="${second}"]`)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(`[id="${first}"]`)).toHaveAttribute("aria-selected", "false");
  expect(errors).toEqual([]);
});

test("N opens Add art with focus inside, and Esc hands it back to the board", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "Add art" });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.classList.contains("modal"))).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".board")).toBeFocused();
  expect(errors).toEqual([]);
});

test("a delete and its undo are keyboard-only, and the prompt owns focus", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const count = await page.locator(".art-tile").count();

  await page.locator(".board").focus();
  await page.keyboard.press("l");     // open My arts
  const remove = page.getByRole("button", { name: /^Delete / }).first();
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".art-tile")).toHaveCount(count - 1);

  await page.locator(".board").focus();
  await page.keyboard.press("Control+z");   // deleting is a "restore" question
  const prompt = page.locator(".undo-prompt");
  await expect(prompt).toBeVisible();
  // A question in the rail, not a dialog: it cannot trap focus, so it says what it is and is
  // announced politely while the action button takes the keyboard.
  await expect(prompt).toHaveAttribute("role", "group");
  await expect(prompt).toHaveAttribute("aria-live", "polite");
  await expect(page.getByRole("button", { name: "Restore art" })).toBeFocused();
  await expect(prompt).toContainText("Restore art?");

  await page.keyboard.press("Escape");      // a second thought
  await expect(prompt).toHaveCount(0);
  await expect(page.locator(".art-tile")).toHaveCount(count - 1);
  await expect(page.locator(".board")).toBeFocused();

  // Ctrl+Z again, then Enter on the focused action restores the art.
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Restore art" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".art-tile")).toHaveCount(count);
  await expect(page.locator(".undo-prompt")).toHaveCount(0);
  await expect(page.locator(".board")).toBeFocused();
  expect(errors).toEqual([]);
});

test("a failed save is an alert, while a deadline is only a status", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // Force a storage failure in this tab: the rail must warn and stay.
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "gridplace-board") throw new DOMException("quota", "QuotaExceededError");
      return real.call(this, key, value);
    };
  });
  await page.locator(".board").focus();
  await page.keyboard.press("t");   // tidy commits a new layout
  await expect(page.locator(".notice-bar.is-danger")).toHaveRole("alert");
  await expect(page.locator(".status-rail > *")).toHaveCount(1);
  expect(errors.filter((message) => !message.includes("Could not save"))).toEqual([]);
});

test("the setting cell and the arrangement cell say what pressing them does", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // The two or three letters on the setting cell are a shortcut; the name has to carry the meaning.
  const tidy = page.locator(".dock-context");
  await expect(tidy).toHaveAccessibleName(/pack every art tightly/i);
  const tidyName = await tidy.getAttribute("aria-label");
  expect(tidyName, "the name is more than the word on its face").not.toBe("Tidy");
  expect(tidyName.length).toBeGreaterThan("Tidy up".length);

  // The arrangement cell names where you are and where the press takes you.
  const mode = page.locator(".dock .mode-btn");
  await expect(mode).toHaveAccessibleName("Arrangement: Free. Switch to Grid");
  await expect(mode).toHaveAttribute("data-tip", "Free · M");

  await page.locator(".board").focus();
  await page.keyboard.press("2");
  await expect(page.locator(".board")).toHaveClass(/mode-sorted/);

  // Using a tool ends the first-run state and the dock hides at rest (6.2); the names below are
  // read while the cells are actually on screen.
  await page.locator(".dock-handle").hover();

  // Sorted lends the row its own order cell: the name reads as a status plus the next choice.
  const sort = page.locator(".dock-context");
  await expect(sort).toHaveAccessibleName(/^Sorted (A–Z|Newest|Largest)\. Change to (A–Z|Newest|Largest)$/);
  await expect(sort).toHaveAccessibleName(/^Sorted A–Z\. Change to /);
  await expect(mode).toHaveAccessibleName("Arrangement: Sorted. Switch to Collage");
  expect(errors).toEqual([]);
});

test("the zoom badge is a button only while it shows", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const badge = page.locator(".zoom-reset");

  // At rest it is not focusable and not in the accessibility tree.
  await expect(badge).toBeDisabled();
  await expect(badge).toHaveAttribute("tabindex", "-1");
  await expect(badge).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByRole("button", { name: "Show whole board" })).toHaveCount(0);

  await page.locator(".board").focus();
  await page.keyboard.press("Tab");     // first art
  await page.keyboard.press("Enter");   // zoom to it
  await expect(badge).toBeEnabled();
  await expect(badge).toHaveAttribute("aria-hidden", "false");
  await expect(page.getByRole("button", { name: "Show whole board" })).toBeVisible();

  // It fades by itself after 1.6 s, and leaves the tab order with the picture.
  await expect(badge).toBeDisabled({ timeout: 5000 });
  await expect(badge).toHaveAttribute("aria-hidden", "true");
  expect(errors).toEqual([]);
});

test("Enter on the rail answers the question after an art was picked", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const count = await page.locator(".art-tile").count();

  // Pick an art first: from then on, the board's Enter handler used to zoom it from anywhere.
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("l");
  const remove = page.getByRole("button", { name: /^Delete / }).first();
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".art-tile")).toHaveCount(count - 1);

  await page.locator(".board").focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: "Restore art" })).toBeFocused();
  await page.keyboard.press("Enter");     // the focused action, not a zoom on the old art
  await expect(page.locator(".art-tile")).toHaveCount(count);
  await expect(page.locator(".zoom-reset")).toHaveText("");
  expect(errors).toEqual([]);
});

test("closing My arts puts the keyboard back on its dock cell", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("l");
  await expect(page.locator(".panel")).toHaveClass(/open/);

  await page.keyboard.press("Escape");   // the Back layer closes the drawer
  await expect(page.locator(".panel")).not.toHaveClass(/open/);
  await expect(page.getByRole("button", { name: "My arts" })).toBeFocused();
  expect(errors).toEqual([]);
});

test("the page keeps pinch-zoom, the board does not", async ({ page }) => {
  await openBoard(page);
  const styles = await page.evaluate(() => ({
    body: getComputedStyle(document.body).touchAction,
    board: getComputedStyle(document.querySelector(".board")).touchAction,
  }));
  expect(styles.body, "the app around the board leaves the browser's touch gestures alone").toBe("auto");
  expect(styles.board, "the board itself handles fingers").toBe("none");
});
