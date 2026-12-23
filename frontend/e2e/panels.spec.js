import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openEmptyBoard, openToolsPanel, stubTiles, watchErrors } from "./helpers.js";
import { KEEP_MS } from "../src/services/persistence.js";

// The My arts sheet (its own local list-sort toggle, unrelated to the board's arrangement),
// the memory meter, and the pinned-header/footer scroll structure of the dialogs.
// Paper is the only theme now; mode seeding uses paper light/dark.

const SHOTS = "test-results/p5";
mkdirSync(SHOTS, { recursive: true });

async function setMode(page, mode, tileCount) {
  await page.evaluate(({ m }) => {
    localStorage.setItem("gridplace-theme", JSON.stringify({ v: 2, theme: "paper", mode: m, accent: "cobalt" }));
  }, { m: mode });
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(tileCount);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
}

async function openPanel(page) {
  await page.mouse.move(5, 5);
  await openToolsPanel(page);
  await page.getByRole("button", { name: /My arts/ }).click();
  await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();
}

const rowNames = (page) => page.evaluate(() =>
  [...document.querySelectorAll('[data-testid="art-row-name"]')].map((el) => el.querySelector("span span").textContent));
const boardOrder = (page) => page.evaluate(() =>
  [...document.querySelectorAll(".art-tile")].map((tile) => tile.dataset.id));

test("drawer sort cycles A–Z → Newest → Largest without touching the board (retro light)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setMode(page, "light", FIXTURE.arts.length);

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

  // Storage moved to the sidebar card (prototype): a real progressbar there,
  // and the My arts panel itself no longer repeats it.
  await expect(page.locator('[data-testid="my-arts-panel"] .memory')).toHaveCount(0);
  await expect(page.locator('#sidebar [role="progressbar"]')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/drawer-retro-light.png` });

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

test("drawer in paper dark shows the sort toggle and a mono memory value", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setMode(page, "dark", FIXTURE.arts.length);
  await openPanel(page);
  await expect(page.getByTestId("drawer-sort")).toBeVisible();
  await expect(page.locator('#sidebar [role="progressbar"]')).toBeVisible();
  const mono = await page.locator('#sidebar #sideMem').evaluate((el) => getComputedStyle(el).fontFamily);
  expect(mono.toLowerCase()).toMatch(/jetbrains|mono|consolas|cascadia/);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("paper");
  await page.screenshot({ path: `${SHOTS}/drawer-paper-dark.png` });
  expect(errors).toEqual([]);
});

test("the Add modal scrolls only its list at 500px height; header and footer stay pinned", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1000, height: 500 });
  await openEmptyBoard(page);
  await expect(page.locator("text=Pin your first art")).toBeVisible();

  const small = (i) => ({ _id: `p5-row-${i}`, name: `row art ${i}`, tx: i, ty: 0, px: 0, py: 0, width: 40, height: 40 });
  const backup = { type: "gridplace-board", version: 1, arts: Array.from({ length: 8 }, (_, i) => small(i)), layout: null, ratio: 2 };

  await page.getByRole("button", { name: "Export or import board" }).click();
  await page.locator('[role="dialog"] input[type="file"]').setInputFiles({
    name: "p5-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
  });

  const dialog = page.getByRole("dialog", { name: "Restore backup" });
  await expect(dialog).toBeVisible();
  await expect(page.locator('[data-testid="upload-row"]')).toHaveCount(8);
  await expect(page.locator('[data-testid="dropzone"]')).toBeVisible();

  const geo = () => page.evaluate(() => {
    const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
    const list = document.querySelector('[data-testid="upload-list"]');
    const dlg = document.querySelector('[role="dialog"]');
    return {
      modal: box('[role="dialog"]'), head: box(".modal-title"), foot: box('[data-testid="upload-footzone"]'),
      add: box('[data-testid="upload-add"]'),
      scrollable: list.scrollHeight > list.clientHeight + 4,
      modalScrolls: dlg.scrollHeight > dlg.clientHeight + 1,
    };
  });

  const before = await geo();
  expect(before.scrollable, "the upload list overflows and scrolls").toBe(true);
  expect(before.modalScrolls, "the modal card itself does not scroll").toBe(false);
  expect(before.foot.bottom, "footer fully inside the modal without scrolling it").toBeLessThanOrEqual(before.modal.bottom + 1);
  expect(before.add.bottom).toBeLessThanOrEqual(500);

  await page.evaluate(() => { const l = document.querySelector('[data-testid="upload-list"]'); l.scrollTop = l.scrollHeight; });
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
  await expect(page.locator('[data-testid="excluded-row"]')).toHaveCount(9);
  await expect(page.getByRole("button", { name: /Download record/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Dismiss and save board/ })).toBeVisible();

  const geo = await page.evaluate(() => {
    const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
    const list = document.querySelector('[data-testid="excluded-list"]').parentElement;
    return { modal: box('[role="dialog"]'), foot: box('[data-testid="dialog-actions"]'), scrollable: list.scrollHeight > list.clientHeight + 4 };
  });
  expect(geo.scrollable, "the excluded list scrolls").toBe(true);
  expect(geo.foot.bottom).toBeLessThanOrEqual(geo.modal.bottom + 1);
  await page.screenshot({ path: `${SHOTS}/excluded-dialog.png` });
  expect(errors).toEqual([]);
});

test("Files modal and the Delete-all confirm in retro light", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await setMode(page, "light", FIXTURE.arts.length);

  await openToolsPanel(page);
  await page.getByRole("button", { name: "Export or import board" }).click();
  const files = page.getByRole("dialog", { name: "Export or import" });
  await expect(files).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/files-retro-light.png` });
  await page.keyboard.press("Escape");
  await expect(files).toHaveCount(0);

  await openPanel(page);
  await page.getByRole("button", { name: "Delete all arts" }).click();
  const confirm = page.getByRole("alertdialog", { name: /delete all/i });
  await expect(confirm).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/confirm-retro-light.png` });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  expect(errors).toEqual([]);
});
