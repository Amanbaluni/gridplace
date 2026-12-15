import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openEmptyBoard, openSeededBoard, watchErrors } from "./helpers.js";

// Phase 6 — the shared message slot, the first-run teaching state, and the 390px layout.

test("first run leaves the dock out and teaches once", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);

  await expect(page.locator(".wordmark")).toHaveText("Gridplace");
  await expect(page.locator(".empty-hints")).toBeVisible();
  await expect(page.locator(".empty-hints")).toContainText("drag to arrange");
  await expect(page.locator(".empty-hints")).toContainText("resize");
  await expect(page.locator(".empty-hints")).toContainText("compare");

  // The dock waits out in the open on a first visit, even without hovering.
  await expect(page.locator(".dock-zone")).toHaveAttribute("data-first-run", "");
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "1");
  await expect(page.locator(".dock-shell")).toBeInViewport();

  // Add is a real tool: the flag is written and the teaching state ends.
  await page.locator(".empty-add").click();
  await expect(page.getByRole("dialog", { name: "Add art" })).toBeVisible();
  await expect(page.locator(".dock-zone")).not.toHaveAttribute("data-first-run", "");
  await expect(page.locator(".empty-hints")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-hint-seen"))).toBe("1");

  // A reload remembers that the lesson happened.
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator(".dock-zone")).not.toHaveAttribute("data-first-run", "");
  await expect(page.locator(".empty-hints")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the status rail shows one message at a time", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".dock-handle").hover();
  await page.getByRole("button", { name: "Compare recent changes" }).click();
  await expect(page.locator(".status-rail > *")).toHaveCount(1);
  await expect(page.locator(".status-rail .toast")).toContainText("Compare on");

  // A second event replaces the message instead of stacking a second one below it.
  await page.keyboard.press("c");   // off (no toast)
  await page.keyboard.press("c");   // on again: a fresh toast
  await expect(page.locator(".status-rail > *")).toHaveCount(1);
  await expect(page.locator(".status-rail .toast")).toContainText("Compare on");

  // A question outranks a toast and still leaves exactly one child.
  await page.locator(".board").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+z");   // nothing to undo: the board stays put
  await expect(page.locator(".status-rail > *")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("the rail, dock and panel do not overlap at 390px", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);

  await page.locator(".dock-handle").click();
  const dock = await page.locator(".dock-shell").boundingBox();
  const rail = await page.locator(".status-rail").boundingBox();
  expect(dock).not.toBeNull();
  expect(rail).not.toBeNull();
  expect(dock.y, "the dock sits below the rail").toBeGreaterThan(rail.y + rail.height - 1);
  expect(dock.x).toBeGreaterThanOrEqual(0);
  expect(dock.x + dock.width).toBeLessThanOrEqual(390);

  // The zoom control is top-left; the rail moved below it on narrow screens.
  const zoom = await page.locator(".zoom-reset").boundingBox();
  expect(zoom).not.toBeNull();
  expect(rail.y, "the rail starts under the zoom control").toBeGreaterThanOrEqual(zoom.y + zoom.height);

  // The arts drawer fits the screen too.
  await page.getByRole("button", { name: "My arts" }).click();
  await page.waitForTimeout(300);   // the drawer slides in over one short transition
  const panel = await page.locator(".panel").boundingBox();
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(390);
  expect(panel.y + panel.height).toBeLessThanOrEqual(844);
  expect(errors).toEqual([]);
});

// Phase 7 — the dock: six square cells, one row that never changes shape, and a side button that
// lives in the empty gutter beside it rather than in the row.

// The modes in the order the keys 1..4 pick them.
const MODES = ["grid", "sorted", "collage", "free"];

// One measurement of the whole dock, taken in the browser so the tests compare boxes, not rules.
async function readDock(page) {
  return page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const dockEl = document.querySelector(".dock");
    const style = getComputedStyle(dockEl);
    const context = document.querySelector(".dock-context");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      shell: box(document.querySelector(".dock-shell")),
      dock: box(dockEl),
      // the row's own frame: the padding and the hairline around the cells; the gap is counted apart
      frame: ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
        .reduce((total, prop) => total + parseFloat(style[prop]), 0),
      gap: parseFloat(style.columnGap) || 0,
      // the six tools only: the mode's own setting is not a seat in the row
      cells: [...document.querySelectorAll(".dock > .dock-btn")]
        .filter((el) => !el.classList.contains("dock-context"))
        .map((el) => ({ name: el.getAttribute("aria-label"), ...box(el) })),
      context: context ? { name: context.getAttribute("aria-label"), ...box(context) } : null,
    };
  });
}

// Switches the arrangement with the number key the app documents, and waits for the board to say so.
async function pickMode(page, index) {
  await page.locator(".board").focus();
  await page.keyboard.press(String(index + 1));
  await expect(page.locator(".board")).toHaveClass(new RegExp(`\\bmode-${MODES[index]}\\b`));
}

// Switching with the keyboard ends the first-run state, so the dock steps away; the bottom edge brings
// it back for anything that needs a real click.
async function revealDock(page) {
  await page.locator(".dock-handle").hover();
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "1");
}

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 640 };

test("every dock cell is one size and the row is exactly its cells", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  for (const size of [DESKTOP, PHONE]) {
    await page.setViewportSize(size);
    const cellW = size === DESKTOP ? 54 : 42;
    const cellH = size === DESKTOP ? 48 : 44;

    for (const [index, mode] of MODES.entries()) {
      await pickMode(page, index);
      const dock = await readDock(page);

      // Six tools in every arrangement; the mode's own setting hangs outside the row.
      expect(dock.cells, `${mode} at ${size.width}px is six cells`).toHaveLength(6);

      for (const cell of dock.cells) {
        expect(Math.abs(cell.width - cellW),
          `${mode} at ${size.width}px: ${cell.name} is ${cellW}px wide (${cell.width})`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(cell.height - cellH),
          `${mode} at ${size.width}px: ${cell.name} is ${cellH}px tall (${cell.height})`).toBeLessThanOrEqual(0.5);
      }

      // the row is exactly the cells, the gaps and its own frame
      const cells = dock.cells.reduce((total, cell) => total + cell.width, 0);
      expect(Math.abs(dock.dock.width - (cells + dock.gap * (dock.cells.length - 1) + dock.frame)),
        `${mode} at ${size.width}px: the dock is the cells, gaps, padding and border`).toBeLessThanOrEqual(0.5);
    }
  }
  expect(errors).toEqual([]);
});

test("the dock is centred in the window and never overflows it", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  for (const size of [DESKTOP, PHONE]) {
    await page.setViewportSize(size);
    for (const [index, mode] of MODES.entries()) {
      await pickMode(page, index);
      const { dock, viewport } = await readDock(page);
      const left = dock.left;
      const right = viewport.width - dock.right;
      expect(Math.abs(left - right),
        `${mode} at ${size.width}px is centred (${left}px left, ${right}px right)`).toBeLessThanOrEqual(1);
      expect(left, `${mode} at ${size.width}px starts inside the screen`).toBeGreaterThanOrEqual(0);
      expect(right, `${mode} at ${size.width}px ends inside the screen`).toBeGreaterThanOrEqual(0);
    }
  }
  expect(errors).toEqual([]);
});

test("the mode's own setting hangs off the row and never moves it", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  for (const size of [DESKTOP, PHONE, SMALL]) {
    await page.setViewportSize(size);
    let row = null;

    for (const [index, mode] of MODES.entries()) {
      await pickMode(page, index);
      await revealDock(page);
      const { dock, cells, context, viewport } = await readDock(page);

      // The bar itself is the same box in every arrangement: the setting comes and goes without
      // widening, narrowing or shifting the six tools (the bug this replaced).
      if (!row) row = dock;
      expect(Math.abs(dock.left - row.left),
        `${mode} at ${size.width}px: the row starts where it always does (${dock.left}px vs ${row.left}px)`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(dock.width - row.width),
        `${mode} at ${size.width}px: the row is as wide as it always is (${dock.width}px vs ${row.width}px)`).toBeLessThanOrEqual(0.5);

      if (mode !== "sorted" && mode !== "free") {
        expect(context, `${mode} at ${size.width}px has no setting of its own`).toBeNull();
        continue;
      }

      // The setting sits outside the row, on its left, one small gap away: a square block, level with
      // the row's centre line, never taller than a cell.
      expect(context, `${mode} at ${size.width}px has its own setting`).not.toBeNull();
      expect(context.right, `${mode} at ${size.width}px: the setting is left of the row`).toBeLessThanOrEqual(dock.left + 0.5);
      expect(dock.left - context.right, `${mode} at ${size.width}px: one gap from the row`)
        .toBeGreaterThan(0);
      expect(dock.left - context.right, `${mode} at ${size.width}px: no more than a gap from the row`)
        .toBeLessThanOrEqual(8);
      expect(Math.abs(context.width - context.height), `${mode} at ${size.width}px: the setting is square`)
        .toBeLessThanOrEqual(0.5);
      expect(context.height, `${mode} at ${size.width}px: it is no taller than a cell`)
        .toBeLessThanOrEqual(cells[0].height + 0.5);
      const mid = (box) => box.top + box.height / 2;
      expect(Math.abs(mid(context) - mid(cells[0])), `${mode} at ${size.width}px: it sits on the row's centre line`)
        .toBeLessThanOrEqual(1);

      // nothing hangs past the screen edge, even at 320px
      expect(context.left, `${mode} at ${size.width}px: the setting starts inside the screen`).toBeGreaterThanOrEqual(0);
      expect(viewport.width - context.right, `${mode} at ${size.width}px: and ends inside it`).toBeGreaterThan(0);
    }
  }
  expect(errors).toEqual([]);
});

test("only free and sorted lend the dock a setting of their own", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // grid and collage have no setting of their own, so the row stays six cells and one bar
  await pickMode(page, 0);
  await expect(page.locator(".dock-context")).toHaveCount(0);

  await pickMode(page, 1);
  await expect(page.locator(".dock-context")).toHaveCount(1);

  await pickMode(page, 2);
  await expect(page.locator(".dock-context")).toHaveCount(0);

  await pickMode(page, 3);
  await expect(page.locator(".dock-context")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("the mode's own setting explains itself on a phone, not with a mouse", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // With a mouse the label under the icon is there to change, so a toast would only repeat it.
  await page.setViewportSize(DESKTOP);
  await pickMode(page, 1);
  await revealDock(page);
  await page.locator(".dock-context").click();
  await expect(page.locator(".status-rail .toast")).toHaveCount(0);

  // On a phone the cells carry no labels, so pressing the setting says what it just did.
  await page.setViewportSize(PHONE);
  await page.getByRole("button", { name: "Show tools" }).click();
  await pickMode(page, 1);
  const setting = page.locator(".dock-context");
  await setting.click();
  await expect(setting).toHaveAttribute("data-tip", /^Order: /);
  const tip = await setting.getAttribute("data-tip");
  await expect(page.locator(".status-rail .toast")).toContainText(tip);

  expect(errors).toEqual([]);
});

test("the setting's icon cycles with the order it applies", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.setViewportSize(DESKTOP);
  await pickMode(page, 1);   // sorted
  await revealDock(page);

  // Three orders, three glyphs: the icon is the state, which is all the label-less phone has.
  const glyphs = new Map();
  const setting = page.locator(".dock-context");
  for (let step = 0; step < 3; step++) {
    const label = await setting.getAttribute("aria-label");
    const glyph = await setting.locator("svg").innerHTML();
    const order = label.split(".")[0];   // "Sorted A–Z"
    if (glyphs.has(order)) expect(glyphs.get(order), `${order} keeps its glyph`).toBe(glyph);
    else glyphs.set(order, glyph);
    await setting.click();
    await expect(setting).not.toHaveAttribute("aria-label", label);
  }

  expect([...glyphs.keys()]).toHaveLength(3);
  expect(new Set(glyphs.values()).size, "each order has a glyph of its own").toBe(3);
  expect(errors).toEqual([]);
});

test("the dock slides away once the pointer leaves it", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const view = page.viewportSize();

  // A first visit holds the dock out in the open; using one tool ends the teaching state.
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "1");
  await page.getByRole("button", { name: "Compare recent changes" }).click();
  await expect(page.locator(".dock-zone")).not.toHaveAttribute("data-first-run", "");

  // The pointer is on the shell after the click, which keeps it there; the middle of the board does
  // not. An idle wait then covers the 0.3s pause plus the 180ms slide.
  await page.mouse.move(view.width / 2, view.height / 2);
  await page.waitForTimeout(900);
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "0");

  const { shell, viewport } = await readDock(page);
  expect(shell.top, "the shell is below the screen edge").toBeGreaterThanOrEqual(viewport.height);
  expect(errors).toEqual([]);
});

// The satellite floats a gap left of the row with nothing hittable between: crossing that gap used to
// drop the hover, and the instant `inert` that followed could not be hovered back. The bridge (::before
// on the shell) carries the pointer across and down; the 500ms grace keeps `inert` behind the CSS hide.
test("crossing slowly from the satellite to a cell keeps the dock shown and clickable", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(DESKTOP);
  await openBoard(page);
  await pickMode(page, 3);   // free: the satellite is Tidy/Fit, enabled with the fixture's 32 arts
  await revealDock(page);
  await expect(page.locator(".dock-context")).toBeEnabled();

  const { dock, context, cells, viewport } = await readDock(page);
  const satMidX = (context.left + context.right) / 2;
  const satMidY = (context.top + context.bottom) / 2;
  const gapX = (context.right + dock.left) / 2;
  const shellState = () => page.evaluate(() => {
    const el = document.querySelector(".dock-shell");
    return { inert: el.inert, ariaHidden: el.getAttribute("aria-hidden") };
  });

  // Onto the satellite, then straight down along its column to the bottom edge: the bridge holds the
  // hover all the way, where the 240px handle strip alone would have let it go.
  await page.mouse.move(satMidX, satMidY, { steps: 15 });
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "1");
  await page.mouse.move(satMidX, viewport.height - 2, { steps: 15 });
  await page.waitForTimeout(400);
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "1");
  expect(await shellState(), "still not inert at the bottom edge").toEqual({ inert: false, ariaHidden: "false" });

  // Back up to the satellite, then slowly across the gap onto the first cell, pausing in the gap well
  // past the old 300ms CSS hide delay.
  await page.mouse.move(satMidX, satMidY, { steps: 15 });
  await page.mouse.move(gapX, satMidY, { steps: 15 });
  await page.waitForTimeout(700);
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "1");
  expect(await shellState(), "paused in the gap, the dock is still shown").toEqual({ inert: false, ariaHidden: "false" });

  const cell = cells[0];
  const cellX = (cell.left + cell.right) / 2;
  const cellY = (cell.top + cell.bottom) / 2;
  await page.mouse.move(cellX, cellY, { steps: 15 });
  await page.mouse.click(cellX, cellY);
  await expect(page.locator(".board")).toHaveClass(/\bmode-grid\b/);   // free wraps to grid: the click landed

  // Fully away, the grace (500ms) plus the CSS pause and slide hide it again, inert and out of the tree.
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.waitForTimeout(1200);
  await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "0");
  expect(await shellState(), "gone for good once the pointer is away").toEqual({ inert: true, ariaHidden: "true" });
  expect(errors).toEqual([]);
});

test("delete all is one centred line at 390px", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await openBoard(page);

  // The dock waits in the open on a first visit, so the drawer opens without hovering first.
  await page.getByRole("button", { name: "My arts" }).click();
  await page.waitForTimeout(300);   // the drawer slides in over one short transition
  await expect(page.locator(".panel-clear")).toBeVisible();

  // Both boxes come from one measurement: reading them separately would let the drawer keep sliding
  // between the two reads and report a difference that is not in the layout.
  const boxes = await page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    };
    const clear = document.querySelector(".panel-clear");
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
  // The background refresh wave is not what this test measures, and it can fire while the drawer is
  // open. Going offline pauses it, so the count below only moves if a thumbnail asks for a tile.
  await context.setOffline(true);
  await page.waitForTimeout(250);   // let a wave that had already started finish
  const painted = requests.length;

  await page.locator(".dock-handle").hover();
  await page.getByRole("button", { name: "My arts" }).click();

  // The drawer names when this browser last saved the board (the document's updatedAt).
  await expect(page.locator(".panel-saved")).toHaveText(/^Last saved \d{2}:\d{2}/);

  // Every row takes its picture from the board canvas already on screen.
  await expect(page.locator(".panel-thumb.is-ready")).toHaveCount(FIXTURE.arts.length);
  expect(requests.length, "opening My arts asks wplace for nothing").toBe(painted);

  const thumb = page.locator(".panel-thumb").first();
  await expect(thumb).toHaveAccessibleName(/^Update thumbnail for /);
  const size = await thumb.locator("canvas").evaluate((canvas) => [canvas.width, canvas.height]);
  expect(size).toEqual([88, 88]);

  // A click recaptures the current canvas, with the loading state visible in between. The state is
  // only 180 ms long, so it is observed rather than raced from a second round trip.
  const sawLoading = page.evaluate(() => new Promise((resolve) => {
    const el = document.querySelector(".panel-thumb");
    if (el.classList.contains("is-loading")) { resolve(true); return; }
    const observer = new MutationObserver(() => {
      if (!el.classList.contains("is-loading")) return;
      observer.disconnect();
      resolve(true);
    });
    observer.observe(el, { attributes: true, attributeFilter: ["class"] });
    setTimeout(() => { observer.disconnect(); resolve(false); }, 5000);
  }));
  await thumb.click();
  expect(await sawLoading, "the row says it is copying the canvas").toBe(true);
  await expect(thumb).not.toHaveClass(/is-loading/);
  expect(requests.length, "refreshing a thumbnail asks wplace for nothing").toBe(painted);
  expect(errors).toEqual([]);
});

test("a phone's dialogs and drawer float in the middle and step above the keyboard", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await openBoard(page);

  const centre = (box) => box.y + box.height / 2;
  const bottomGap = (box) => PHONE.height - (box.y + box.height);
  const setKeyboard = (px) => page.evaluate((inset) => {
    if (inset) document.documentElement.style.setProperty("--kb-inset", `${inset}px`);
    else document.documentElement.style.removeProperty("--kb-inset");
  }, px);
  const showDock = async () => {
    await page.locator(".dock-handle").click();
    await expect(page.locator(".dock-shell")).toHaveCSS("opacity", "1");
  };

  // Add art: a card centred in the screen, not a sheet hanging off the bottom edge.
  await showDock();
  await page.getByRole("button", { name: "Add art" }).click();
  const add = page.getByRole("dialog", { name: "Add art" });
  await expect(add).toBeVisible();
  const addBox = await add.boundingBox();
  expect(Math.abs(centre(addBox) - PHONE.height / 2), "the dialog is centred").toBeLessThanOrEqual(1);
  expect(bottomGap(addBox), "a gap under the card, clear of the nav bar").toBeGreaterThan(20);

  // The keyboard's band is reserved: the card lifts and keeps its bottom above the keyboard.
  await setKeyboard(320);
  const lifted = await add.boundingBox();
  expect(centre(lifted), "the dialog re-centres in the free space").toBeLessThan(centre(addBox));
  expect(lifted.y + lifted.height, "nothing of the dialog hides behind the keyboard")
    .toBeLessThanOrEqual(PHONE.height - 320 - 10 + 1);
  await setKeyboard(0);
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);

  // Files: the same centred frame.
  await showDock();
  await page.getByRole("button", { name: "Export or import board" }).click();
  const files = page.getByRole("dialog", { name: "Export or import" });
  await expect(files).toBeVisible();
  const filesBox = await files.boundingBox();
  expect(Math.abs(centre(filesBox) - PHONE.height / 2), "the files dialog is centred too").toBeLessThanOrEqual(1);
  expect(bottomGap(filesBox), "and clears the bottom edge").toBeGreaterThan(20);
  await page.keyboard.press("Escape");

  // The arts drawer is a card as well, and it lifts for the keyboard instead of running under it.
  await showDock();
  await page.getByRole("button", { name: "My arts" }).click();
  await page.waitForTimeout(300);
  const panel = page.locator(".panel");
  const panelBox = await panel.boundingBox();
  expect(Math.abs(centre(panelBox) - PHONE.height / 2), "the drawer is centred").toBeLessThanOrEqual(1);
  expect(bottomGap(panelBox), "the drawer never reaches the bottom edge").toBeGreaterThan(0);

  await setKeyboard(320);
  const liftedPanel = await panel.boundingBox();
  expect(liftedPanel.y + liftedPanel.height, "the drawer's footer stays above the keyboard")
    .toBeLessThanOrEqual(PHONE.height - 320 - 10 + 1);
  await setKeyboard(0);

  expect(errors).toEqual([]);
});

test("the phone drawer fades as it leaves and its delete line is not a boxed button", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openBoard(page);

  await page.locator(".dock-handle").click();
  await page.getByRole("button", { name: "My arts" }).click();
  const panel = page.locator(".panel");
  await expect(panel).toHaveClass(/open/);
  await expect(panel).toHaveCSS("opacity", "1");

  // Move off the dock button: the pointer would otherwise rest over the foot and light its hover.
  await page.mouse.move(4, 4);
  await page.waitForTimeout(200);

  // Delete all is a line in the foot, not a bordered box inside the bordered card.
  const clear = await page.locator(".panel-clear").evaluate((el) => {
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

  // Closing has to fade as it drops: sliding a card this tall alone ends in a hard cut.
  const leaving = await panel.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { properties: cs.transitionProperty, durations: cs.transitionDuration };
  });
  expect(leaving.properties).toContain("opacity");
  expect(leaving.properties).toContain("transform");

  await page.locator(".panel-head .icon-btn").click();
  await expect(panel).not.toHaveClass(/open/);
  await expect(panel).toHaveCSS("opacity", "0");
  expect(errors).toEqual([]);
});

// On a touch screen there is no hover to leave: a tap's :hover sticks to the dock after it slides
// away. The handle is the only way back, so its grip icon must be there the moment the square is.
test.describe("touch handle", () => {
  test.use({ hasTouch: true });

  test("the grip icon is there as soon as the dock hides on a tap", async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(PHONE);
    await openEmptyBoard(page);   // first visit: the dock waits in the open

    await page.getByRole("button", { name: "My arts" }).tap();
    await expect(page.locator(".panel")).toHaveClass(/open/);

    const handle = await page.evaluate(() => {
      const bars = document.querySelector(".dock-handle .handle-bars");
      const icon = bars.querySelector("svg");
      const box = icon.getBoundingClientRect();
      return {
        hoverNone: matchMedia("(hover: none)").matches,
        barsOpacity: getComputedStyle(bars).opacity,
        display: getComputedStyle(icon).display,
        width: box.width,
        height: box.height,
      };
    });
    expect(handle.hoverNone, "the test runs with a touch pointer").toBe(true);
    expect(handle.display).toBe("block");
    expect(handle.barsOpacity, "the icon does not wait for the sticky hover to clear").toBe("1");
    expect(handle.width).toBeGreaterThan(0);
    expect(handle.height).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});
