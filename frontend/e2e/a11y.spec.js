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
  // announced politely (via the rail's always-mounted live region) while the button takes the keyboard.
  await expect(prompt).toHaveAttribute("role", "group");
  await expect(page.locator('[role="status"]')).toContainText("Restore art?");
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
  await expect(page.locator(".notice-bar.is-danger")).toBeVisible();
  // The alert rides the rail's always-mounted assertive region; the visible plate is presentation.
  await expect(page.locator('[role="alert"]')).toContainText("Not saved");
  await expect(page.locator(".status-plate")).toHaveCount(1);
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
  const panel = page.locator('[data-testid="tools-panel"]');

  // The one-word faces carry their meaning in their names.
  await expect(page.getByRole("button", { name: "Add art" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^My arts, 32 arts?$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export or import board" })).toBeVisible();

  // Free's Tidy: the name is more than the word on its face.
  const tidy = page.locator('[data-testid="setting-btn"]');
  await expect(tidy).toHaveAccessibleName(/pack every art tightly/i);
  expect((await tidy.getAttribute("aria-label")).length, "the name carries the meaning").toBeGreaterThan("Tidy".length);

  // The four tiles name their arrangement and carry the pressed state.
  for (const label of ["Free", "Grid", "Sorted", "Collage"]) {
    const tile = page.getByRole("button", { name: `Arrangement: ${label}`, exact: true });
    await expect(tile).toBeVisible();
  }
  await expect(panel).toHaveAttribute("data-arr", "free");
  await expect(page.locator('[data-testid="mode-free"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator('[data-testid="mode-grid"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-testid="mode-free"]')).toHaveAttribute("aria-pressed", "false");

  // Grid's strip is text, not a control: "— none" must have no button role.
  await expect(page.locator('.tp-strip[data-for="grid"]')).toContainText("— none");
  await expect(page.locator('.tp-strip[data-for="grid"] button')).toHaveCount(0);
  await expect(page.getByRole("button", { name: /none/i })).toHaveCount(0);

  // Sorted's segments name the full order and carry the pressed state; picking one presses it.
  await page.locator('[data-testid="mode-sorted"]').click();
  await expect(page.locator('[data-testid="sort-name"]')).toHaveAccessibleName(/Sort A to Z/i);
  await expect(page.locator('[data-testid="sort-newest"]')).toHaveAccessibleName(/Sort newest first/i);
  await expect(page.locator('[data-testid="sort-size"]')).toHaveAccessibleName(/Sort largest first/i);
  await page.locator('[data-testid="sort-size"]').click();
  await expect(page.locator('[data-testid="sort-size"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-testid="sort-name"]')).toHaveAttribute("aria-pressed", "false");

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

  // Every visible target is at least 44px in both axes.
  const small = await panel.evaluate((root) => [...root.querySelectorAll("button")]
    .filter((el) => {
      const strip = el.closest(".tp-strip");
      return el.getBoundingClientRect().width > 0 && (!strip || getComputedStyle(strip).display !== "none");
    })
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute("data-testid"), width: r.width, height: r.height };
    })
    .filter((b) => b.width < 43.5 || b.height < 43.5));
  expect(small, "no panel target under 44px").toEqual([]);
  expect(errors).toEqual([]);
});

test("Tab walks the panel in order with a visible ring, and Esc lands back on the handle", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // Undo must be tabbable, so make a change first (tidy), which also ends first-run.
  await page.locator(".board").focus();
  await page.keyboard.press("t");
  await openToolsPanel(page);
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();

  // Opening the panel moves focus to its first option (Add); the handle's own
  // focus ring sits on its thin bar, not the whole button box.
  await expect(page.locator('[data-testid="add-btn"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");   // back to the handle, keyboard modality (ring shows)
  const barRing = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector(".handle-bar"));
    return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
  });
  expect(barRing.style, "handle bar ring is solid").toBe("solid");
  expect(barRing.width, "handle bar ring is at least 2px").toBeGreaterThanOrEqual(2);
  await page.keyboard.press("Tab");   // handle -> Add (first panel option)
  await expect(page.locator('[data-testid="add-btn"]')).toBeFocused();

  // From Add, Tab visits Arts · Files ·
  // the four tiles · the free strip · Undo · Compare, each with a solid ring at least 2px wide.
  const seen = [];
  for (let stop = 0; stop < 9; stop++) {
    await page.keyboard.press("Tab");
    const here = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      return {
        testid: el.getAttribute("data-testid"),
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineStyle: cs.outlineStyle,
      };
    });
    seen.push(here.testid);
    expect(here.outlineStyle, `${here.testid}: the ring is solid`).toBe("solid");
    expect(here.outlineWidth, `${here.testid}: the ring is at least 2px (${here.outlineWidth})`).toBeGreaterThanOrEqual(2);
  }
  expect(seen, "tab order through the panel").toEqual([
    "arts-btn", "files-btn",
    "mode-free", "mode-grid", "mode-sorted", "mode-collage",
    "setting-btn", "undo-btn", "compare-btn",
  ]);

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "0");
  await expect(page.locator('[data-testid="handle"]')).toBeFocused();
  expect(errors).toEqual([]);
});

test("focus is never hidden behind the panel: Tab out and board keys close it first", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.locator(".board").focus();
  await page.keyboard.press("t");   // a change to undo, and first-run over
  const panel = page.locator('[data-testid="tools-panel"]');

  const hitAtCentreOf = async () => page.evaluate(() => {
    // The selected art (if any) under the board's activedescendant, else the board itself:
    // whatever is hit at its centre must not be the panel covering the focused control.
    const board = document.querySelector(".board");
    const id = board.getAttribute("aria-activedescendant");
    const art = id && document.getElementById(id);
    const target = art ?? board;
    const r = target.getBoundingClientRect();
    const x = Math.min(innerWidth - 1, Math.max(0, (r.left + r.right) / 2));
    const y = Math.min(innerHeight - 1, Math.max(0, (r.top + r.bottom) / 2));
    const hit = document.elementFromPoint(x, y);
    return {
      insidePanel: Boolean(hit?.closest(".tools-panel")),
      focusedInPanel: Boolean(document.activeElement?.closest?.(".tools-panel")),
    };
  });

  // Tab out past the last control: the panel gives up before focus can sit behind it.
  await openToolsPanel(page);
  await page.locator('[data-testid="compare-btn"]').focus();
  await page.keyboard.press("Tab");
  await expect(panel).toHaveCSS("opacity", "0");
  expect(await hitAtCentreOf(), "nothing focused is under the panel after Tab out").toEqual({
    insidePanel: false, focusedInPanel: false,
  });

  // ArrowRight with the board focused: the panel closes before the key moves the selection,
  // so the newly selected art is never obscured by it.
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");   // first art in reading order
  const first = await page.locator(".board").getAttribute("aria-activedescendant");
  await openToolsPanel(page);
  await page.locator(".board").focus();
  await page.keyboard.press("ArrowRight");
  await expect(panel).toHaveCSS("opacity", "0");
  const second = await page.locator(".board").getAttribute("aria-activedescendant");
  expect(second, "the arrow still moved the selection").not.toBe(first);
  expect(await hitAtCentreOf(), "the selected art is hit, not covered by the panel").toEqual({
    insidePanel: false, focusedInPanel: false,
  });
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

  // It fades by itself after 1.6 s, and leaves the tab order with the picture. If it holds focus
  // when the timer fires, focus moves to the board first instead of dropping to <body>.
  await badge.focus();
  await expect(badge).toBeDisabled({ timeout: 5000 });
  await expect(badge).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(".board")).toBeFocused();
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

test("closing My arts puts the keyboard back on the panel's Arts button", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // Open the panel by hand first: the drawer is opened from its Arts button, which only
  // exists to take focus back while the panel is open (opened with L from a shut panel,
  // closing it hands the keyboard to the board instead).
  await openToolsPanel(page);
  await page.getByRole("button", { name: "My arts" }).click();
  await expect(page.locator(".panel")).toHaveClass(/open/);

  await page.keyboard.press("Escape");   // the Back layer closes the drawer
  await expect(page.locator(".panel")).not.toHaveClass(/open/);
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
    close: document.activeElement?.classList.contains("modal-close"),
    inside: !!document.activeElement?.closest('[role="dialog"]'),
  }));
  expect(afterTab.close, "first Tab must not land on Close").toBe(false);
  expect(afterTab.inside).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // The confirm question (delete-all) is labelled by its title and described by its detail.
  await openToolsPanel(page);
  await page.getByRole("button", { name: "My arts" }).click();
  await expect(page.locator(".panel")).toHaveClass(/open/);
  await page.locator(".panel-clear").click();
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

    // The zoom chip's coarse height applies whether or not it is currently shown.
    const zoomHeight = await page.locator(".zoom-reset").evaluate((el) => parseFloat(getComputedStyle(el).height));
    expect(zoomHeight).toBeGreaterThanOrEqual(44);

    await page.locator(".board").focus();
    await page.keyboard.press("n");
    const dialog = page.getByRole("dialog", { name: "Add art" });
    await expect(dialog).toBeVisible();
    const closeBox = await page.locator(".modal-close").boundingBox();
    expect(Math.min(closeBox.width, closeBox.height)).toBeGreaterThanOrEqual(43.5);   // sub-pixel rounding at emulated DPR
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await openToolsPanel(page);
    await page.getByRole("button", { name: "My arts" }).click();
    await expect(page.locator(".panel")).toHaveClass(/open/);
    const thumbBox = await page.locator(".panel-thumb").first().boundingBox();
    expect(Math.min(thumbBox.width, thumbBox.height)).toBeGreaterThanOrEqual(43.5);

    // A rendered .btn (the confirm's Cancel/Add buttons) reaches the coarse min-height.
    await page.locator(".panel-clear").click();
    const confirm = page.getByRole("alertdialog", { name: /delete all/i });
    await expect(confirm).toBeVisible();
    const btnMinHeight = await confirm.locator(".btn").first().evaluate((el) => parseFloat(getComputedStyle(el).minHeight));
    expect(btnMinHeight).toBeGreaterThanOrEqual(44);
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
