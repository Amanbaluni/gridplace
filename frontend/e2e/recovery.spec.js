import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openSeededBoard, stubTiles, watchErrors } from "./helpers.js";

const DAY = 86_400_000;

// A saved board that cannot be read must never be silently overwritten. The raw text is copied to a
// quarantine key, the board key stays exactly as it was, and the page offers Export / Restore / Discard.
test("an unreadable saved board is quarantined, exportable and only deleted by Discard", async ({ page }) => {
  const errors = watchErrors(page);
  const raw = '{"arts": [';
  await openSeededBoard(page, { raw });

  const dialog = page.getByRole("alertdialog", { name: "Saved board needs attention" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Nothing was overwritten");

  // rendering, and the empty board the page shows, must not replace the saved text
  await expect(page.locator(".art-tile")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-board"))).toBe(raw);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-quarantine"))).toBe(raw);

  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export" }).click();
  const download = await downloading;
  expect(readFileSync(await download.path(), "utf8")).toBe(raw);
  expect(download.suggestedFilename()).toMatch(/^gridplace-unreadable-\d{4}-\d{2}-\d{2}\.json$/);

  await dialog.getByRole("button", { name: "Discard" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Discard saved text?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Discard" }).click();

  await expect.poll(() => page.evaluate(() => localStorage.getItem("gridplace-board"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("gridplace-quarantine"))).toBeNull();
  await expect(page.locator(".art-tile")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Restore puts a fixed quarantined board back and reloads into it", async ({ page }) => {
  const errors = watchErrors(page);
  await openSeededBoard(page, { raw: "{broken" });
  const dialog = page.getByRole("alertdialog", { name: "Saved board needs attention" });
  await expect(dialog).toBeVisible();

  const fixed = JSON.stringify({ arts: [FIXTURE.arts[0]], layout: null, ratio: null });
  await page.evaluate((text) => localStorage.setItem("gridplace-quarantine", text), fixed);
  await dialog.getByRole("button", { name: "Restore" }).click();

  await expect(page.locator(".art-tile")).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-quarantine"))).toBeNull();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).arts.length)).toBe(1);
  expect(errors).toEqual([]);
});

test("a still-broken Restore says why and leaves the board in quarantine", async ({ page }) => {
  const errors = watchErrors(page);
  await openSeededBoard(page, { raw: "{broken" });
  const dialog = page.getByRole("alertdialog", { name: "Saved board needs attention" });
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(dialog).toContainText("not valid JSON");
  expect(await page.evaluate(() => localStorage.getItem("gridplace-board"))).toBe("{broken");
  expect(await page.evaluate(() => localStorage.getItem("gridplace-quarantine"))).toBe("{broken");
  expect(errors).toEqual([]);
});

// Arts that can't be shown (too large, or damaged) don't stop the rest of the board from loading; they
// are listed with a one-off download of exactly those entries.
test("excluded arts are listed and download as exactly those entries", async ({ page }) => {
  const errors = watchErrors(page);
  const huge = { _id: "huge", name: "Huge art", tx: 4, ty: 4, px: 0, py: 0, width: 5000, height: 5000 };
  const broken = { _id: "broken", name: "Broken art" };
  const board = { ...FIXTURE, arts: [...FIXTURE.arts, huge, broken] };
  await openSeededBoard(page, { board });

  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  const dialog = page.getByRole("dialog", { name: /not loaded/i });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("2 arts not loaded");
  await expect(dialog).toContainText("Huge art");
  await expect(dialog).toContainText("Broken art");
  await expect(dialog).toContainText("2048");

  await expect(dialog).toContainText("can't be re-imported");
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download record" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^gridplace-excluded-\d{4}-\d{2}-\d{2}\.json$/);
  const saved = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(Array.isArray(saved)).toBe(true);
  expect(saved).toEqual([{ ...huge, reason: "too-large" }, { ...broken, reason: "invalid" }]);

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

// The arts that could not load stay in the saved board while the list is open, so a reload without
// dismissing brings the list back. Dismissing is what allows the board to be written without them,
// and the copy of their raw entries goes away with it.
test("a reload without dismissing keeps the arts that could not load", async ({ page }) => {
  const errors = watchErrors(page);
  const huge = { _id: "huge", name: "Huge art", tx: 4, ty: 4, px: 0, py: 0, width: 5000, height: 5000 };
  await openSeededBoard(page, { board: { ...FIXTURE, arts: [...FIXTURE.arts, huge] } });

  const dialog = page.getByRole("dialog", { name: /not loaded/i });
  await expect(dialog).toBeVisible();
  const savedArts = () => page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).arts.length);
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-excluded") ?? "null")?.length ?? null);

  // nothing is saved over the arts while their list is unseen
  await expect.poll(kept).toBe(1);
  expect(await savedArts()).toBe(FIXTURE.arts.length + 1);

  await page.reload();
  await expect(dialog).toBeVisible();
  expect(await savedArts()).toBe(FIXTURE.arts.length + 1);

  await dialog.getByRole("button", { name: "Dismiss and save board" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(savedArts).toBe(FIXTURE.arts.length);
  await expect.poll(kept).toBeNull();

  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

// When the browser refuses to store the board the page says so and keeps saying so, instead of showing
// a toast once; Retry writes the pending document as soon as storage works again.
test("a refused save leaves a persistent sticky toast and Retry clears it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(({ saved, at }) => {
    if (sessionStorage.getItem("gridplace-e2e-seeded") !== "1") {
      localStorage.clear();
      localStorage.setItem("gridplace-board", saved);
      localStorage.setItem("gridplace-expires", String(at));
      sessionStorage.setItem("gridplace-e2e-seeded", "1");
    }
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "gridplace-board" && window.__failSaves) throw new DOMException("full", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
    window.__failSaves = true;
  }, { saved: JSON.stringify(FIXTURE), at: Date.now() + 30 * DAY });
  await stubTiles(page);
  await page.goto("/");
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);

  const banner = page.locator(".toast.toast-danger");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Not saved");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

  // a reload does not hide the problem: the same board still cannot be written
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect(banner).toBeVisible();

  await page.evaluate(() => { window.__failSaves = false; });
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(banner).toBeHidden();

  // the retried write kept the board and gave it a revision
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")));
  expect(saved.arts.length).toBe(FIXTURE.arts.length);
  expect(saved.rev).toBeGreaterThanOrEqual(1);
  expect(saved.updatedAt).toBeGreaterThan(0);
  // the failed write is logged on purpose; every other console error is a bug
  expect(errors.filter((text) => !text.includes("Could not save"))).toEqual([]);
});

test("a board that loads cleanly shows no recovery dialogs", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await expect(page.getByRole("alertdialog", { name: "Saved board needs attention" })).toBeHidden();
  await expect(page.getByRole("dialog", { name: /not loaded/i })).toBeHidden();
  expect(errors).toEqual([]);
});
