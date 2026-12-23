import { expect, test } from "@playwright/test";
import { openBoard, openToolsPanel, watchErrors } from "./helpers.js";

// Phase 6 — the board is a listbox, a keyboard can add/delete/undo, and prompts take focus and
// give it back instead of leaving it on the page behind them.

test("the board itself shows a visible focus ring when keyboard focus lands on it", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  const outline = await page.locator(".board").evaluate((el) => {
    const style = getComputedStyle(el);
    return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset };
  });
  expect(outline.style).not.toBe("none");
  expect(parseFloat(outline.width)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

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

  // The visible outline fades after 1100ms, but the AT selection must not: a screen-reader user
  // who pauses loses their place if aria-selected evaporates with the highlight.
  await page.waitForTimeout(1300);
  await expect(board).toHaveAttribute("aria-activedescendant", second);
  await expect(page.locator(`[id="${second}"]`)).toHaveAttribute("aria-selected", "true");

  // Announcements ride one always-mounted live region: the same DOM node carries the next flash.
  const sameRegion = await page.evaluate(() => {
    const region = document.querySelector('[role="status"]');
    window.__srRegion = region;
    return !!region;
  });
  expect(sameRegion).toBe(true);
  await page.keyboard.press("ArrowRight");
  const persistent = await page.evaluate(() => document.querySelector('[role="status"]') === window.__srRegion);
  expect(persistent).toBe(true);
  expect(errors).toEqual([]);
});

test("N opens Add art with focus inside, and Esc hands it back to the board", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "Add art" });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".board")).toBeFocused();
  expect(errors).toEqual([]);
});

test("a delete and its undo are keyboard-only, and the prompt toast does not steal focus", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const count = await page.locator(".art-tile").count();

  await page.locator(".board").focus();
  await page.keyboard.press("l");     // open My arts
  // Opening the sheet focuses its first row (rAF); wait for that settle before
  // moving focus, or the effect can steal it back (seen on WebKit).
  await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();
  await page.waitForTimeout(300);   // the dialog entrance settles (WebKit focus during it is lost)
  const remove = page.getByRole("button", { name: /^Delete / }).first();
  await remove.focus();
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".art-tile")).toHaveCount(count - 1);

  // Undo shortcuts are blocked under a modal by design: close My arts first.
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="my-arts-panel"]')).toHaveCount(0);
  await page.locator(".board").focus();
  await page.keyboard.press("Control+z");   // deleting is a "restore" question
  const prompt = page.locator(".toast");
  await expect(prompt).toBeVisible();
  // A sticky toast, not a dialog: it never takes focus — the board keeps it,
  // and the question is announced via the always-mounted polite live region.
  await expect(page.locator('[role="status"]').filter({ hasText: "Restore deleted art" })).toContainText("Restore deleted art");
  await expect(prompt).toContainText("Restore deleted art");
  await expect(page.locator(".board")).toBeFocused();

  await page.keyboard.press("Escape");      // a second thought
  await expect(prompt).toHaveCount(0);
  await expect(page.locator(".art-tile")).toHaveCount(count - 1);
  await expect(page.locator(".board")).toBeFocused();

  // Ctrl+Z again, then Enter on the toast's Undo action restores the art and
  // puts focus back on the board (the action button unmounts with the toast).
  await page.keyboard.press("Control+z");
  const action = page.locator(".toast").getByRole("button", { name: "Undo" });
  await expect(action).toBeVisible();
  await action.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".art-tile")).toHaveCount(count);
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
  await expect(page.locator(".toast.toast-danger")).toBeVisible();
  // The alert rides the toast's always-mounted assertive region; the visible pill is presentation.
  await expect(page.locator('[role="alert"]')).toContainText("Not saved");
  await expect(page.locator(".toast")).toHaveCount(1);
  expect(errors.filter((message) => !message.includes("Could not save"))).toEqual([]);
});

test("every panel control's name says what pressing it does", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // Tidy first (a committed change, so Undo below has something to name) — the tidy key ends the
  // first-run state and shuts the panel, so open it again with the handle.
  await page.locator(".board").focus();
  await page.keyboard.press("t");
  await openToolsPanel(page);
  const panel = page.locator('[data-testid="dock"]');

  // The one-word faces carry their meaning in their names.
  await expect(page.getByRole("button", { name: "Add art" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^My arts, 32 arts?$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export or import board" })).toBeVisible();

  // Free's Tidy: the name is more than the word on its face.
  const tidy = page.locator('[data-testid="setting-btn"]');
  await expect(tidy).toHaveAccessibleName(/pack every art tightly/i);
  expect((await tidy.getAttribute("aria-label")).length, "the name carries the meaning").toBeGreaterThan("Tidy".length);

  // The four tiles name their arrangement and carry the checked state (radiogroup).
  for (const label of ["Free", "Grid", "Collage"]) {
    const tile = page.locator(`[data-testid="mode-${label.toLowerCase()}"]`);
    await expect(tile).toBeVisible();
    await expect(tile).toHaveAccessibleName(`Arrangement: ${label}`);
  }
  await page.locator('[data-testid="mode-free"]').click();
  await expect(page.locator('[data-testid="mode-free"]')).toHaveAttribute("aria-checked", "true");
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator('[data-testid="mode-grid"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-testid="mode-free"]')).toHaveAttribute("aria-checked", "false");

  // Grid's strip is the sort radiogroup (Sorted merged into Grid).
  await expect(page.locator('[data-testid="setting-btn"]')).toHaveCount(0);

  // The sort segments name the full order and carry the checked state; picking one checks it.
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator('[data-testid="sort-name"]')).toHaveAccessibleName(/Sort A to Z/i);
  await expect(page.locator('[data-testid="sort-newest"]')).toHaveAccessibleName(/Sort newest first/i);
  await expect(page.locator('[data-testid="sort-size"]')).toHaveAccessibleName(/Sort largest first/i);
  await page.locator('[data-testid="sort-size"]').click();
  await expect(page.locator('[data-testid="sort-size"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-testid="sort-name"]')).toHaveAttribute("aria-checked", "false");

  // Collage's Reshuffle names the seed it will replace.
  await page.locator('[data-testid="mode-collage"]').click();
  await expect(page.locator('[data-testid="reshuffle-btn"]')).toHaveAccessibleName(/^New collage seed \d+/);

  // Compare carries its pressed state; Undo's name carries the change being undone.
  const compare = page.locator('[data-testid="compare-btn"]');
  await expect(compare).toHaveAccessibleName("Compare recent changes");
  await expect(compare).toHaveAttribute("aria-pressed", "false");
  await compare.click();
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-testid="undo-btn"]')).toHaveAccessibleName(/^Undo \S/);

  // Every visible target matches the prototype's desktop sizes (28px segments up).
  const small = await panel.evaluate((root) => [...root.querySelectorAll("button")]
    .filter((el) => el.getBoundingClientRect().width > 0)
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute("data-testid"), width: r.width, height: r.height };
    })
    .filter((b) => b.width < 27.5 || b.height < 27.5));
  expect(small, "no panel target under the prototype's 28px floor").toEqual([]);
  expect(errors).toEqual([]);
});

test("Tab walks the shell controls in order, each with a visible ring", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // Undo must be tabbable, so make a change first (tidy).
  await page.locator(".board").focus();
  await page.keyboard.press("t");
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();

  // Tab on the board itself steps art selection (focus stays on the board by
  // design), so start the walk at the sidebar's My arts action: Tab then
  // visits the remaining sidebar actions, then the toolbar's checked
  // arrangement (roving tabindex: one stop), then the strip action — each
  // stop showing a solid ring (outline or focus ring shadow) at least 2px.
  await page.locator('[data-testid="arts-btn"]').focus();
  const seen = [];
  for (let stop = 0; stop < 14; stop++) {
    await page.keyboard.press("Tab");
    const here = await page.evaluate(() => {
      const el = document.activeElement;
      if (!(el instanceof Element)) return { id: null };
      const cs = getComputedStyle(el);
      return {
        id: el.getAttribute("data-testid") ?? el.getAttribute("aria-label"),
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineStyle: cs.outlineStyle,
        shadow: cs.boxShadow,
      };
    });
    if (!here.id) break;
    seen.push(here.id);
    const ringVisible = here.outlineStyle === "solid" && here.outlineWidth >= 2 || here.shadow !== "none";
    expect(ringVisible, `${here.id}: a visible focus ring (outline ${here.outlineStyle} ${here.outlineWidth}px, shadow ${here.shadow})`).toBe(true);
    if (here.id === "setting-btn") break;
  }
  expect(seen, "tab order reaches the sidebar actions then the toolbar").toEqual(
    expect.arrayContaining(["compare-btn", "files-btn", "mode-free"]),
  );
  expect(seen.indexOf("mode-free") >= 0 || seen.some((s) => s?.startsWith("mode-")), "a dock arrangement stop").toBe(true);
  expect(seen.at(-1), "the walk ends at the strip action").toBe("setting-btn");

  // Esc on the open Appearance card closes it and returns focus to its trigger.
  await page.getByRole("button", { name: /Appearance/ }).click();
  await expect(page.getByRole("dialog", { name: "Appearance" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Appearance" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Appearance/ })).toBeFocused();
  expect(errors).toEqual([]);
});

test("focus is never trapped behind the dock: Tab leaves it and board keys keep working", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.locator(".board").focus();
  await page.keyboard.press("t");   // a change to undo

  const hitAtCentreOf = async () => page.evaluate(() => {
    const board = document.querySelector(".board");
    const id = board.getAttribute("aria-activedescendant");
    const art = id && document.getElementById(id);
    const target = art ?? board;
    const r = target.getBoundingClientRect();
    const x = Math.min(innerWidth - 1, Math.max(0, (r.left + r.right) / 2));
    const y = Math.min(innerHeight - 1, Math.max(0, (r.top + r.bottom) / 2));
    const hit = document.elementFromPoint(x, y);
    return {
      insideDock: Boolean(hit?.closest('[data-testid="dock"]')),
      focusedInDock: Boolean(document.activeElement?.closest?.('[data-testid="dock"]')),
    };
  });

  // Tab out past the dock's last control: focus leaves the dock (no trap, no hidden focus).
  // The toolbar's right cluster (undo/expand/add) follows the strip action in
  // DOM order, so keep tabbing until focus actually leaves the dock.
  await openToolsPanel(page);
  await page.locator('[data-testid="setting-btn"]').focus();
  let afterTabs = await hitAtCentreOf();
  for (let tab = 0; tab < 8 && afterTabs.focusedInDock; tab++) {
    await page.keyboard.press("Tab");
    afterTabs = await hitAtCentreOf();
  }
  expect(afterTabs, "after Tab out nothing focused sits in the dock").toEqual({
    insideDock: false, focusedInDock: false,
  });

  // ArrowRight with the board focused still moves the selection (the dock no
  // longer needs closing first, and the selected art is hit-testable).
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");   // first art in reading order
  const first = await page.locator(".board").getAttribute("aria-activedescendant");
  await page.keyboard.press("ArrowRight");
  const second = await page.locator(".board").getAttribute("aria-activedescendant");
  expect(second, "the arrow still moved the selection").not.toBe(first);
  expect(await hitAtCentreOf(), "the selected art is hit, not covered by the dock").toEqual({
    insideDock: false, focusedInDock: false,
  });
  expect(errors).toEqual([]);
});


test("the zoom badge appears when zoomed in and returns to the whole board", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // Mounted but faded at rest (disabled + unfocusable while faded, so Tab
  // never lands on an invisible control; opacity-based hiding reads as
  // "visible" to Playwright, so assert the class/disabled contract instead).
  await expect(page.locator(".zoom-reset")).toHaveCount(1);
  await expect(page.locator(".zoom-reset")).not.toHaveClass(/\bon\b/);
  await expect(page.locator(".zoom-reset")).toBeDisabled();
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");     // first art
  await page.keyboard.press("Enter");   // zoom to it
  await expect(page.locator(".board")).toHaveAttribute("data-focus", "");
  await expect(page.locator(".zoom-reset.on")).toBeVisible();
  await expect(page.locator(".zoom-reset")).toContainText(/\d+%/);

  // The badge fades ~1.6 s after the glide settles: click it while lit, and
  // if a slow round missed the window, nudge the zoom so it relights.
  const boardBox = await page.locator(".board").boundingBox();
  await page.mouse.move(boardBox.x + boardBox.width / 2, boardBox.y + boardBox.height / 2);
  await expect.poll(async () => {
    const lit = await page.evaluate(() => document.querySelector(".zoom-reset")?.classList.contains("on"));
    if (lit) {
      await page.locator(".zoom-reset").click({ timeout: 3000 }).catch(() => {});
      return page.evaluate(() => !document.querySelector(".board")?.hasAttribute("data-focus"));
    }
    await page.mouse.wheel(0, -100);
    return false;
  }, { timeout: 15_000 }).toBe(true);
  expect(errors).toEqual([]);
});


test("Enter on the toast action answers the question after an art was picked", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const count = await page.locator(".art-tile").count();

  // Pick an art first: from then on, the board's Enter handler used to zoom it from anywhere.
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("l");
  await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();
  await page.waitForTimeout(300);   // the dialog entrance settles (WebKit focus during it is lost)
  const remove = page.getByRole("button", { name: /^Delete / }).first();
  await remove.focus();
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".art-tile")).toHaveCount(count - 1);

  // Close My arts first: undo shortcuts are blocked under a modal by design.
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="my-arts-panel"]')).toHaveCount(0);
  await page.locator(".board").focus();
  await page.keyboard.press("Control+z");
  const action = page.locator(".toast").getByRole("button", { name: "Undo" });
  await expect(action).toBeVisible();
  await action.focus();
  await expect(action).toBeFocused();
  await page.keyboard.press("Enter");     // the focused action, not a zoom on the old art
  await expect(page.locator(".art-tile")).toHaveCount(count);
  expect(errors).toEqual([]);
});

test("closing My arts puts the keyboard back on the panel's Arts button", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // Open the panel by hand first: the drawer is opened from its Arts button, which only
  // exists to take focus back while the panel is open (opened with L from a shut panel,
  // closing it hands the keyboard to the board instead).
  await openToolsPanel(page);
  await page.getByRole("button", { name: "My arts" }).click();
  await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();

  await page.keyboard.press("Escape");   // the Back layer closes the drawer
  await expect(page.locator('[data-testid="my-arts-panel"]')).toBeHidden();
  await expect(page.getByRole("button", { name: "My arts" })).toBeFocused();
  expect(errors).toEqual([]);
});

test("dialogs are labelled by their titles, first focus is visible, and first Tab enters the task", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "Add art" });
  await expect(dialog).toBeVisible();
  const labelled = await dialog.evaluate((el) => ({
    ref: el.getAttribute("aria-labelledby"),
    title: el.querySelector("h2")?.id,
    outline: getComputedStyle(el).outlineStyle,
  }));
  expect(labelled.ref).toBeTruthy();
  expect(labelled.ref).toBe(labelled.title);
  expect(labelled.outline).not.toBe("none", "the container shows a ring while it holds first focus");
  await page.keyboard.press("Tab");
  const afterTab = await page.evaluate(() => ({
    close: document.activeElement?.getAttribute("aria-label") === "Close",
    inside: !!document.activeElement?.closest('[role="dialog"]'),
  }));
  expect(afterTab.close, "first Tab must not land on Close").toBe(false);
  expect(afterTab.inside).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The confirm question (delete-all) is labelled by its title and described by its detail.
  await openToolsPanel(page);
  await page.getByRole("button", { name: "My arts" }).click();
  await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();
  await page.getByRole("button", { name: "Delete all arts" }).click();
  const confirm = page.getByRole("alertdialog", { name: /delete all/i });
  await expect(confirm).toBeVisible();
  const described = await confirm.evaluate((el) => ({
    by: el.getAttribute("aria-describedby"),
    detail: el.querySelector("p")?.id,
  }));
  expect(described.by).toBeTruthy();
  expect(described.by).toBe(described.detail);
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(errors).toEqual([]);
});

test.describe("coarse pointers", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("dialog and drawer targets are at least 44px on touch", async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page);

     await page.locator(".board").focus();
    await page.keyboard.press("n");
    const dialog = page.getByRole("dialog", { name: "Add art" });
    await expect(dialog).toBeVisible();
    const closeBox = await page.getByRole("dialog", { name: "Add art" }).getByRole("button", { name: "Close" }).boundingBox();
    expect(Math.min(closeBox.width, closeBox.height)).toBeGreaterThanOrEqual(43.5);   // sub-pixel rounding at emulated DPR
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await openToolsPanel(page);
    await page.tap("#mobileMenuBtn");   // the sidebar lives in the drawer on phones
    await page.getByTestId("arts-btn").click();
    await expect(page.locator('[data-testid="my-arts-panel"]')).toBeVisible();
    const thumbBox = await page.locator('[data-testid="panel-thumb"]').first().boundingBox();
    expect(Math.min(thumbBox.width, thumbBox.height)).toBeGreaterThanOrEqual(43.5);

    // A rendered .btn (the confirm's Cancel/Add buttons) reaches the coarse min-height.
    await page.getByRole("button", { name: "Delete all arts" }).click();
    const confirm = page.getByRole("alertdialog", { name: /delete all/i });
    await expect(confirm).toBeVisible();
    const btnBox = await confirm.getByRole("button", { name: "Cancel" }).boundingBox();
    expect(btnBox.height, "confirm buttons are coarse targets").toBeGreaterThanOrEqual(43.5);
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(errors).toEqual([]);
  });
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
