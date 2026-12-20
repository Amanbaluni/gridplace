import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openEmptyBoard, openSeededBoard, openToolsPanel, watchErrors } from "./helpers.js";

// The shared message slot, first-run teaching, the dock/app-bar shell, and
// the 390px layout. (Handle/panel-scaling tests were deleted with that UI;
// dock geometry lives in tray.spec.js.)

test("first run on an empty board teaches with hints and its own Add", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);

  await expect(page.getByText("Pin your first art")).toBeVisible();
  await expect(page.locator('[aria-label="Board gestures"]')).toContainText("drag to arrange");
  await expect(page.locator('[aria-label="Board gestures"]')).toContainText("resize");
  await expect(page.locator('[aria-label="Board gestures"]')).toContainText("compare");

  // The shell is simply there: dock visible even on an empty board.
  await expect(page.locator('[data-testid="dock"]')).toBeVisible();

  // Add is a real tool: the flag is written and the teaching state ends.
  await page.getByRole("button", { name: "Add art" }).first().click();
  await expect(page.getByRole("dialog", { name: "Add art" })).toBeVisible();
  await expect(page.locator('[aria-label="Board gestures"]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-hint-seen"))).toBe("1");

  // A reload remembers that the lesson happened.
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator('[aria-label="Board gestures"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the status rail shows one message at a time", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await openToolsPanel(page);
  await page.getByRole("button", { name: "Compare recent changes" }).click();
  // (The rail also always carries its two visually-hidden live regions; exactly one plate shows.)
  await expect(page.locator(".status-rail .status-plate")).toHaveCount(1);
  await expect(page.locator(".status-rail .toast")).toContainText("Compare on");

  // A second event replaces the message instead of stacking a second one below it.
  await page.keyboard.press("c");   // off (no toast)
  await page.keyboard.press("c");   // on again: a fresh toast
  await expect(page.locator(".status-rail .status-plate")).toHaveCount(1);
  await expect(page.locator(".status-rail .toast")).toContainText("Compare on");

  // A question outranks a toast and still leaves exactly one visible plate.
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+z");   // nothing to undo: the board stays put
  await expect(page.locator(".status-rail .status-plate")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("Export/Import tile press travels 1px and never lives in a scroll region", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.getByRole("button", { name: "Export or import board" }).click();
  await expect(page.getByRole("dialog", { name: "Export or import" })).toBeVisible();

  const btn = page.getByRole("button", { name: "Export", exact: true });
  const box = await btn.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(150);
  const pressed = await page.evaluate(() => {
    const el = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Export");
    const s = getComputedStyle(el);
    const scrollEl = el.closest("[data-testid='upload-list'], .modal-scroll");
    return {
      // Tailwind v4 translate utilities use the CSS `translate` property, not `transform`.
      travel: s.translate !== "none" ? s.translate : s.transform,
      scrollable: !!scrollEl,
      overflowAmount: scrollEl ? Math.max(scrollEl.scrollHeight - scrollEl.clientHeight, scrollEl.scrollWidth - scrollEl.clientWidth) : 0,
    };
  });
  await page.mouse.up();

  expect(pressed.travel, "the shared press travel applies").toMatch(/1px|matrix\(1, 0, 0, 1, 0, 1\)/);
  expect(pressed.scrollable, "pressable tiles never live inside a scroll region").toBe(false);
  expect(pressed.overflowAmount).toBe(0);
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("app bar, dock and drawer fit inside 390px without overlapping", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);

  await openToolsPanel(page);
  const dock = await page.locator('[data-testid="dock"]').boundingBox();
  const bar = await page.locator("header").boundingBox();
  expect(dock).not.toBeNull();
  expect(bar).not.toBeNull();
  expect(dock.x).toBeGreaterThanOrEqual(0);
  expect(dock.x + dock.width).toBeLessThanOrEqual(390);
  expect(dock.y, "the dock sits below the app bar").toBeGreaterThan(bar.y + bar.height - 1);
  expect(bar.x).toBeGreaterThanOrEqual(0);
  expect(bar.x + bar.width).toBeLessThanOrEqual(390);

  // The My arts sheet fits the screen too.
  await page.getByTestId("arts-btn").click();
  await page.waitForTimeout(300);   // the sheet slides in over one short transition
  const panel = await page.locator('[data-testid="my-arts-panel"]').boundingBox();
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(390);
  expect(panel.y + panel.height).toBeLessThanOrEqual(844);
  expect(errors).toEqual([]);
});

// The modes in the order the keys 1..4 pick them.
const MODES = ["grid", "sorted", "collage", "free"];

// Switches the arrangement with the number key the app documents, and waits for the board to say so.
async function pickMode(page, index) {
  await page.locator(".board").focus();
  await page.keyboard.press(String(index + 1));
  await expect(page.locator(".board")).toHaveClass(new RegExp(`\\bmode-${MODES[index]}\\b`));
}

async function revealPanel(page) {
  await openToolsPanel(page);
}

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

test("dock controls are at least 44px in every arrangement", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.setViewportSize(DESKTOP);

  for (const [index, mode] of MODES.entries()) {
    await pickMode(page, index);
    await revealPanel(page);

    // The picked radio reads checked (the dock's own state), whatever the strip.
    await expect(page.locator(`[data-testid="mode-${mode}"]`)).toHaveAttribute("aria-checked", "true");

    // Every visible dock target — arrangement buttons and the strip control(s) — is
    // at least 44px in both axes at desktop size.
    const controls = await page.evaluate(() => [...document.querySelectorAll('[data-testid="dock"] button')]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { testid: el.getAttribute("data-testid"), width: r.width, height: r.height };
      }));
    expect(controls.length, `${mode}: dock has controls`).toBeGreaterThan(0);
    for (const c of controls) {
      expect(c.width, `${mode}: ${c.testid} at least 44px wide (${c.width})`).toBeGreaterThanOrEqual(43.5);
      expect(c.height, `${mode}: ${c.testid} at least 44px tall (${c.height})`).toBeGreaterThanOrEqual(43.5);
    }
  }
  expect(errors).toEqual([]);
});

test("each arrangement's strip says and does the right thing", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.setViewportSize(DESKTOP);
  await revealPanel(page);
  const dock = page.locator('[data-testid="dock"]');

  // Grid has no setting of its own: the strip explains instead of offering a button.
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator('[data-testid="mode-grid"]')).toHaveAttribute("aria-checked", "true");
  await expect(dock).toContainText("no setting");

  // Collage: Reshuffle carries the current seed in its name and in the visible seed chip;
  // pressing it increments both, and says nothing in the status rail (the chip is the feedback).
  await page.locator('[data-testid="mode-collage"]').click();
  const reshuffle = page.locator('[data-testid="reshuffle-btn"]');
  await expect(reshuffle).toBeEnabled();
  await expect(reshuffle).toContainText("Reshuffle");
  await expect(reshuffle).toHaveAccessibleName(/^New collage seed \d+/);
  const seedBefore = Number((await reshuffle.getAttribute("aria-label")).match(/\d+/)[0]);
  await expect(page.locator('[data-testid="seed-label"]')).toHaveText(`seed ${seedBefore}`);
  await reshuffle.click();
  await expect(reshuffle).toHaveAccessibleName(new RegExp(`^New collage seed ${seedBefore + 1}\\b`));
  await expect(page.locator('[data-testid="seed-label"]')).toHaveText(`seed ${seedBefore + 1}`);
  await expect(page.locator(".status-rail .toast")).toHaveCount(0);

  // Sorted: three segments, three icons, one pressed. Picking one presses it directly
  // (no cycling), and the other two release.
  await page.locator('[data-testid="mode-sorted"]').click();
  const segments = ["name", "newest", "size"].map((id) => page.locator(`[data-testid="sort-${id}"]`));
  const glyphs = [];
  for (const segment of segments) {
    await expect(segment).toBeVisible();
    glyphs.push(await segment.locator("svg").innerHTML());
  }
  expect(new Set(glyphs).size, "each order has an icon of its own").toBe(3);
  for (const segment of segments) {
    await segment.click();
    await expect(segment).toHaveAttribute("aria-pressed", "true");
    for (const other of segments) {
      if (other !== segment) await expect(other).toHaveAttribute("aria-pressed", "false");
    }
  }
  await expect(page.locator(".status-rail .toast")).toHaveCount(0);

  // Free: Tidy, enabled with the fixture's arts, named for what it does.
  await page.locator('[data-testid="mode-free"]').click();
  const setting = page.locator('[data-testid="setting-btn"]');
  await expect(setting).toBeEnabled();
  await expect(setting).toContainText("Tidy");
  await expect(setting).toHaveAccessibleName(/pack every art tightly/i);
  expect(errors).toEqual([]);
});

test("free's Tidy is disabled below two arts", async ({ page }) => {
  const errors = watchErrors(page);
  const single = { ...FIXTURE, arts: [FIXTURE.arts[0]] };
  await openBoard(page, single);
  await revealPanel(page);
  await page.locator('[data-testid="mode-free"]').click();
  await expect(page.locator('[data-testid="setting-btn"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

test("where the free layout is lost the strip reads Fit, and Tidy after it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await openBoard(page);

  // The saved free layout was made for a wide window, so on this tall screen it is lost:
  // the strip offers Fit (with the fill percentage in its name) instead of Tidy.
  await expect(page.locator(".toast")).toContainText(/fills \d+% of this screen/);
  await revealPanel(page);
  await page.locator('[data-testid="mode-free"]').click();
  const setting = page.locator('[data-testid="setting-btn"]');
  await expect(setting).toContainText("Fit");
  await expect(setting).toHaveAccessibleName(/Fit to this screen: the layout fills \d+% now/);
  await setting.click();
  await expect(setting).toContainText("Tidy");
  await expect(setting).toHaveAccessibleName(/pack every art tightly/i);
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
  expect(errors).toEqual([]);
});

test("delete all is one centred line at 390px", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await openBoard(page);

  await page.getByTestId("arts-btn").click();
  await page.waitForTimeout(300);   // the sheet slides in over one short transition
  const clearBtn = page.getByRole("button", { name: "Delete all arts" });
  await expect(clearBtn).toBeVisible();

  // Both boxes come from one measurement: reading them separately would let the sheet keep sliding
  // between the two reads and report a difference that is not in the layout.
  const boxes = await page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    };
    const clear = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Delete all arts"));
    const icon = box(clear.querySelector("svg"));
    const label = box(clear.querySelector("span"));
    // the icon and the label are one group; the group is what the footer centres
    const group = {
      left: Math.min(icon.left, label.left),
      right: Math.max(icon.left + icon.width, label.left + label.width),
      top: Math.min(icon.top, label.top),
      bottom: Math.max(icon.top + icon.height, label.top + label.height),
    };
    group.width = group.right - group.left;
    group.height = group.bottom - group.top;
    return { clear: box(clear), group };
  });
  const { clear, group } = boxes;
  const centreX = (box) => box.left + box.width / 2;
  const centreY = (box) => box.top + box.height / 2;
  expect(Math.abs(centreX(group) - centreX(clear)),
    `the icon and label are centred across the button (${centreX(group)} vs ${centreX(clear)})`).toBeLessThanOrEqual(2);
  expect(Math.abs(centreY(group) - centreY(clear)),
    `the icon and label are centred down the button (${centreY(group)} vs ${centreY(clear)})`).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test("my arts thumbnails copy the board canvases and never ask for a tile", async ({ page, context }) => {
  const errors = watchErrors(page);
  const requests = [];
  await openSeededBoard(page, { board: FIXTURE, onTileRequest: (url) => requests.push(url) });
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
  // The background refresh wave is not what this test measures, and it can fire while the sheet is
  // open. Going offline pauses it, so the count below only moves if a thumbnail asks for a tile.
  await context.setOffline(true);
  await page.waitForTimeout(250);   // let a wave that had already started finish
  const painted = requests.length;

  await openToolsPanel(page);
  await page.getByTestId("arts-btn").click();

  // The sheet names when this browser last saved the board (the document's updatedAt).
  await expect(page.locator('[data-testid="my-arts-panel"]')).toContainText(/Last saved \d{2}:\d{2}/);

  // Every row takes its picture from the board canvas already on screen (ready = canvas opaque).
  await expect.poll(() => page.locator('[data-testid="panel-thumb"] canvas').evaluateAll(
    (els) => els.filter((c) => getComputedStyle(c).opacity === "1").length,
  ), { timeout: 15_000 }).toBe(FIXTURE.arts.length);
  expect(requests.length, "opening My arts asks wplace for nothing").toBe(painted);

  const thumb = page.locator('[data-testid="panel-thumb"]').first();
  await expect(thumb).toHaveAccessibleName(/^Update thumbnail for /);

  // A click recaptures the current canvas; the loading state (canvas dimmed) is
  // only 180ms long, so it is observed rather than raced from a second round trip.
  const sawLoading = page.evaluate(() => new Promise((resolve) => {
    const el = document.querySelector('[data-testid="panel-thumb"] canvas');
    if (el.classList.contains("opacity-50")) { resolve(true); return; }
    const observer = new MutationObserver(() => {
      if (!el.classList.contains("opacity-50")) return;
      observer.disconnect();
      resolve(true);
    });
    observer.observe(el, { attributes: true, attributeFilter: ["class"] });
    setTimeout(() => { observer.disconnect(); resolve(false); }, 5000);
  }));
  await thumb.click();
  expect(await sawLoading, "the row says it is copying the canvas").toBe(true);
  await expect.poll(() => thumb.locator("canvas").evaluate((c) => getComputedStyle(c).opacity)).toBe("1");
  expect(requests.length, "refreshing a thumbnail asks wplace for nothing").toBe(painted);
  expect(errors).toEqual([]);
});

test("a phone's dialogs centre and step above the keyboard; the sheet fits above it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await openBoard(page);

  const centre = (box) => box.y + box.height / 2;
  const setKeyboard = (px) => page.evaluate((inset) => {
    if (inset) document.documentElement.style.setProperty("--kb-inset", `${inset}px`);
    else document.documentElement.style.removeProperty("--kb-inset");
  }, px);

  // Add art: a card centred in the free space, not a sheet hanging off the bottom edge.
  await page.getByRole("button", { name: "Add art" }).first().click();
  const add = page.getByRole("dialog", { name: "Add art" });
  await expect(add).toBeVisible();
  await page.waitForTimeout(300);   // settle any entrance before measuring the rest pose
  const addBox = await add.boundingBox();
  expect(Math.abs(centre(addBox) - PHONE.height / 2), "the dialog is centred").toBeLessThanOrEqual(2);

  // The keyboard's band is reserved: the card lifts and keeps its bottom above the keyboard.
  await setKeyboard(320);
  const lifted = await add.boundingBox();
  expect(centre(lifted), "the dialog re-centres in the free space").toBeLessThan(centre(addBox));
  expect(lifted.y + lifted.height, "nothing of the dialog hides behind the keyboard")
    .toBeLessThanOrEqual(PHONE.height - 320 - 10 + 1);
  await setKeyboard(0);
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);

  // Files: the same centred frame. At phone width the app-bar Files button is in the
  // overflow set, so reach it through the command palette (the §4.4.1 flow).
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Files");
  await page.keyboard.press("Enter");
  const files = page.getByRole("dialog", { name: "Export or import" });
  await expect(files).toBeVisible();
  await page.waitForTimeout(300);   // settle any entrance before measuring (as above)
  const filesBox = await files.boundingBox();
  expect(Math.abs(centre(filesBox) - PHONE.height / 2), "the files dialog is centred too").toBeLessThanOrEqual(2);
  await page.keyboard.press("Escape");

  // The arts sheet is anchored under the app bar and lifts for the keyboard instead of running under it.
  await page.getByTestId("arts-btn").click();
  await page.waitForTimeout(300);
  const panel = page.locator('[data-testid="my-arts-panel"]');
  await expect(panel).toBeVisible();
  const panelBox = await panel.boundingBox();
  expect(panelBox.y, "the sheet starts under the app bar").toBeGreaterThanOrEqual(56);
  expect(panelBox.x + panelBox.width, "the sheet fits the width").toBeLessThanOrEqual(PHONE.width);

  await setKeyboard(320);
  const liftedPanel = await panel.boundingBox();
  expect(liftedPanel.y + liftedPanel.height, "the sheet's footer stays above the keyboard")
    .toBeLessThanOrEqual(PHONE.height - 320 - 10 + 1);
  await setKeyboard(0);

  expect(errors).toEqual([]);
});

test("the phone sheet fades as it leaves and its delete line is not a boxed button", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openBoard(page);

  await openToolsPanel(page);
  await page.getByTestId("arts-btn").click();
  const panel = page.locator('[data-testid="my-arts-panel"]');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS("opacity", "1");

  // Move off the tools button: the pointer would otherwise rest over the foot and light its hover.
  await page.mouse.move(4, 4);
  await page.waitForTimeout(200);

  // Delete all is a line in the foot, not a bordered box inside the bordered card.
  const clear = await page.getByRole("button", { name: "Delete all arts" }).evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      borders: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
      background: cs.backgroundColor,
      align: cs.justifyContent,
    };
  });
  expect(clear.borders, "no border of its own").toEqual(["0px", "0px", "0px", "0px"]);
  expect(clear.background, "no fill of its own").toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
  expect(clear.align, "centred like a line of text").toBe("center");

  // Closing has to fade as it drops: sliding a sheet this tall alone ends in a hard cut.
  const leaving = await panel.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { properties: cs.transitionProperty, durations: cs.transitionDuration };
  });
  expect(leaving.properties).toContain("opacity");
  expect(leaving.properties).toContain("transform");

  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCSS("opacity", "0");
  expect(errors).toEqual([]);
});

// On a touch screen the dock must stay tappable: every mode button at least 44px.
test.describe("touch dock", () => {
  test.use({ hasTouch: true });

  test("tapping an arrangement works and its target is at least 44px", async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(PHONE);
    await openEmptyBoard(page);

    const grid = page.locator('[data-testid="mode-grid"]');
    await expect(grid).toBeVisible();
    const box = await grid.boundingBox();
    expect(box.height, "the mode button is a touch target").toBeGreaterThanOrEqual(43.5);
    await grid.tap();
    await expect(grid).toHaveAttribute("aria-checked", "true");
    expect(errors).toEqual([]);
  });
});
