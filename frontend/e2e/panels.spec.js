import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openEmptyBoard, openToolsPanel, stubTiles, watchErrors } from "./helpers.js";
import { KEEP_MS } from "../src/services/persistence.js";

// P5: the My arts drawer (its own local list-sort toggle, unrelated to the board's arrangement),
// the pixel memory blocks, and the pinned-header/footer scroll structure of the dialogs.

const SHOTS = "test-results/p5";
mkdirSync(SHOTS, { recursive: true });

async function setTheme(page, theme, mode, tileCount) {
  await page.evaluate(({ t, m }) => {
    localStorage.setItem("gridplace-theme", JSON.stringify({ v: 1, theme: t, mode: m }));
  }, { t: theme, m: mode });
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(tileCount);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
}

async function openPanel(page) {
  await page.mouse.move(5, 5);
  await openToolsPanel(page);
  await page.getByRole("button", { name: "My arts" }).click();
  await expect(page.locator(".panel")).toHaveClass(/open/);
}

const rowNames = (page) => page.locator(".panel .panel-title").allInnerTexts();
const boardOrder = (page) => page.evaluate(() =>
  [...document.querySelectorAll(".art-tile")].map((tile) => tile.dataset.id));

test("drawer sort cycles A–Z → Newest → Largest without touching the board (pixel light)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setTheme(page, "pixel", "light", FIXTURE.arts.length);

  const tilesBefore = await boardOrder(page);
  const storedBefore = await page.evaluate(() => localStorage.getItem("gridplace-board"));
  const sortBefore = await page.evaluate(() => localStorage.getItem("gridplace-sort"));

  await openPanel(page);
  const toggle = page.getByTestId("drawer-sort");
  await expect(toggle).toBeVisible();
  await expect(toggle).toContainText("A–Z");

  const byName = [...FIXTURE.arts].sort((p, q) =>
    new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare(p.name, q.name)).map((a) => a.name);
  expect(await rowNames(page)).toEqual(byName);

  // Pixel theme: ten blocks, no <progress>.
  await expect(page.locator(".panel .mem-blocks i")).toHaveCount(10);
  await expect(page.locator(".panel .mem-blocks i.is-on").first()).toBeVisible();
  await expect(page.locator(".panel progress")).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/drawer-pixel-light.png` });

  await toggle.click();
  await expect(toggle).toContainText("Newest");
  expect(await rowNames(page)).toEqual([...FIXTURE.arts].reverse().map((a) => a.name),
    "Newest is reverse insertion order (arts carry no date field)");

  await toggle.click();
  await expect(toggle).toContainText("Largest");
  const bySize = [...FIXTURE.arts]
    .sort((p, q) => (q.width * q.height) - (p.width * p.height) || FIXTURE.arts.indexOf(p) - FIXTURE.arts.indexOf(q))
    .map((a) => a.name);
  expect(await rowNames(page)).toEqual(bySize);

  // The board itself — tile order, stored layout and persisted board sort — is untouched.
  expect(await boardOrder(page)).toEqual(tilesBefore);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-board"))).toEqual(storedBefore);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-sort"))).toEqual(sortBefore);
  expect(errors).toEqual([]);
});

test("drawer in drafting dark shows the sort toggle and a mono memory value", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setTheme(page, "drafting", "dark", FIXTURE.arts.length);
  await openPanel(page);
  await expect(page.getByTestId("drawer-sort")).toBeVisible();
  await expect(page.locator(".panel progress.memory-bar")).toBeVisible();
  const mono = await page.locator(".panel .memory-value").evaluate((el) => getComputedStyle(el).fontFamily);
  expect(mono.toLowerCase()).toMatch(/mono|consolas|cascadia/);
  await page.screenshot({ path: `${SHOTS}/drawer-drafting-dark.png` });
  expect(errors).toEqual([]);
});

test("the Add modal scrolls only its list at 500px height; header and footer stay pinned", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1000, height: 500 });
  await openEmptyBoard(page);
  await expect(page.locator(".board-empty")).toBeVisible();

  const small = (i) => ({ _id: `p5-row-${i}`, name: `row art ${i}`, tx: i, ty: 0, px: 0, py: 0, width: 40, height: 40 });
  const backup = { type: "gridplace-board", version: 1, arts: Array.from({ length: 8 }, (_, i) => small(i)), layout: null, ratio: 2 };

  await page.locator('[data-testid="handle"]').click();
  await page.getByRole("button", { name: "Export or import board" }).click();
  await page.locator('.modal input[type="file"]').setInputFiles({
    name: "p5-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
  });

  const dialog = page.getByRole("dialog", { name: "Restore backup" });
  await expect(dialog).toBeVisible();
  await expect(page.locator(".upload-row")).toHaveCount(8);
  await expect(page.locator(".dropzone")).toBeVisible();

  const geo = () => page.evaluate(() => {
    const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
    const list = document.querySelector(".upload-list");
    return {
      modal: box(".modal"), head: box(".modal-top"), foot: box(".upload-footzone"),
      add: box(".upload-actions .btn.primary"),
      scrollable: list.scrollHeight > list.clientHeight + 4,
      modalScrolls: document.querySelector(".modal").scrollHeight > document.querySelector(".modal").clientHeight + 1,
    };
  });

  const before = await geo();
  expect(before.scrollable, "the upload list overflows and scrolls").toBe(true);
  expect(before.modalScrolls, "the modal card itself does not scroll").toBe(false);
  expect(before.foot.bottom, "footer fully inside the modal without scrolling it").toBeLessThanOrEqual(before.modal.bottom + 1);
  expect(before.add.bottom).toBeLessThanOrEqual(500);

  await page.evaluate(() => { const l = document.querySelector(".upload-list"); l.scrollTop = l.scrollHeight; });
  await page.waitForTimeout(100);
  const after = await geo();
  expect(after.head.top, "header bbox fixed while the list scrolls").toBeCloseTo(before.head.top, 0);
  expect(after.foot.bottom, "footer bbox fixed while the list scrolls").toBeCloseTo(before.foot.bottom, 0);
  await page.screenshot({ path: `${SHOTS}/add-modal-500px.png` });
  expect(errors).toEqual([]);
});

test("the excluded-arts dialog scrolls only its list and pins Download/Dismiss", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1000, height: 500 });
  const valid = { _id: "p5-kept", name: "kept art", tx: 0, ty: 0, px: 0, py: 0, width: 40, height: 40 };
  const dropped = Array.from({ length: 9 }, (_, i) => ({
    _id: `p5-big-${i}`, name: `too big ${i}`, tx: 0, ty: 0, px: 0, py: 0, width: 3000, height: 40,
  }));
  const board = { arts: [valid, ...dropped], layout: null, ratio: 2, rev: 0, writerId: null, updatedAt: Date.now() };
  await page.addInitScript(({ saved, at }) => {
    if (sessionStorage.getItem("gridplace-e2e-seeded") === "1") return;
    localStorage.clear();
    localStorage.setItem("gridplace-board", saved);
    localStorage.setItem("gridplace-expires", String(at));
    sessionStorage.setItem("gridplace-e2e-seeded", "1");
  }, { saved: JSON.stringify(board), at: Date.now() + KEEP_MS });
  await stubTiles(page);
  await page.goto("/");

  const dialog = page.getByRole("dialog", { name: /not loaded/i });
  await expect(dialog).toBeVisible();
  await expect(page.locator(".excluded-list li")).toHaveCount(9);
  await expect(page.getByRole("button", { name: /Download record/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Dismiss and save board/ })).toBeVisible();

  const geo = await page.evaluate(() => {
    const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
    const list = document.querySelector(".excluded-list");
    return { modal: box(".modal"), foot: box(".recovery-actions"), scrollable: list.scrollHeight > list.clientHeight + 4 };
  });
  expect(geo.scrollable, "the excluded list scrolls").toBe(true);
  expect(geo.foot.bottom).toBeLessThanOrEqual(geo.modal.bottom + 1);
  await page.screenshot({ path: `${SHOTS}/excluded-dialog.png` });
  expect(errors).toEqual([]);
});

test("Files modal and the Delete-all confirm in pixel light", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setTheme(page, "pixel", "light", FIXTURE.arts.length);

  await openToolsPanel(page);
  await page.getByRole("button", { name: "Export or import board" }).click();
  const files = page.getByRole("dialog", { name: "Export or import" });
  await expect(files).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/files-pixel-light.png` });
  await page.keyboard.press("Escape");
  await expect(files).toHaveCount(0);

  await openPanel(page);
  await page.locator(".panel-clear").click();
  const confirm = page.getByRole("alertdialog", { name: /delete all/i });
  await expect(confirm).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/confirm-pixel-light.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  expect(errors).toEqual([]);
});
