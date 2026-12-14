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
    const divider = document.querySelector(".dock-divider");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      shell: box(document.querySelector(".dock-shell")),
      dock: box(dockEl),
      // the row's own frame: the padding and the hairline around the cells; the gap is counted apart
      frame: ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
        .reduce((total, prop) => total + parseFloat(style[prop]), 0),
      gap: parseFloat(style.columnGap) || 0,
      cells: [...document.querySelectorAll(".dock-btn")].map((el) => ({ name: el.getAttribute("aria-label"), ...box(el) })),
      context: context ? { name: context.getAttribute("aria-label"), ...box(context) } : null,
      divider: divider ? box(divider) : null,
    };
  });
}

// Switches the arrangement with the number key the app documents, and waits for the board to say so.
async function pickMode(page, index) {
  await page.locator(".board").focus();
  await page.keyboard.press(String(index + 1));
  await expect(page.locator(".board")).toHaveClass(new RegExp(`\\bmode-${MODES[index]}\\b`));
}

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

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
      const withSetting = mode === "free" || mode === "sorted";

      // Six tools, plus the mode's own setting in free and sorted. A seventh cell widens the row; it
      // never squeezes the others.
      expect(dock.cells, `${mode} at ${size.width}px has ${withSetting ? "seven" : "six"} cells`)
        .toHaveLength(withSetting ? 7 : 6);

      for (const cell of dock.cells) {
        expect(Math.abs(cell.width - cellW),
          `${mode} at ${size.width}px: ${cell.name} is ${cellW}px wide (${cell.width})`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(cell.height - cellH),
          `${mode} at ${size.width}px: ${cell.name} is ${cellH}px tall (${cell.height})`).toBeLessThanOrEqual(0.5);
      }

      // the row is exactly the cells, the hairline, the gaps and its own frame
      const cells = dock.cells.reduce((total, cell) => total + cell.width, 0);
      const parts = dock.cells.length + (dock.divider ? 1 : 0);
      const dividers = dock.divider ? dock.divider.width : 0;
      expect(Math.abs(dock.dock.width - (cells + dividers + dock.gap * (parts - 1) + dock.frame)),
        `${mode} at ${size.width}px: the dock is the cells plus the divider, gaps, padding and border`).toBeLessThanOrEqual(0.5);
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

test("the mode's own setting sits inside the row, after a hairline", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  for (const size of [DESKTOP, PHONE]) {
    await page.setViewportSize(size);
    for (const index of [1, 3]) {   // sorted and free: the two modes that carry a setting
      await pickMode(page, index);
      const { dock, cells, context, divider } = await readDock(page);
      expect(context, `${MODES[index]} at ${size.width}px has its own setting`).not.toBeNull();
      expect(divider, `${MODES[index]} at ${size.width}px separates it from the tools`).not.toBeNull();

      // inside the row, on the near side of the divider
      expect(context.left, `${MODES[index]} at ${size.width}px: the setting is inside the row`).toBeGreaterThan(dock.left);
      expect(context.right, `${MODES[index]} at ${size.width}px: it ends before the divider`).toBeLessThanOrEqual(divider.left + 0.5);
      expect(divider.left - context.right, `${MODES[index]} at ${size.width}px: it is one gap from the divider`).toBeLessThanOrEqual(3);
      expect(Math.abs(divider.width - 1), `${MODES[index]} at ${size.width}px: the divider is a hairline`).toBeLessThanOrEqual(0.5);
      expect(divider.right, `${MODES[index]} at ${size.width}px: the tools start after it`).toBeLessThanOrEqual(cells[1].left + 0.5);

      // the same size as the six tools, so the row never changes rhythm
      expect(Math.abs(context.width - cells[0].width), `${MODES[index]} at ${size.width}px: the setting is a cell wide`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(context.height - cells[0].height), `${MODES[index]} at ${size.width}px: and a cell tall`).toBeLessThanOrEqual(0.5);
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
  await expect(page.locator(".dock-divider")).toHaveCount(0);

  await pickMode(page, 1);
  await expect(page.locator(".dock-context")).toHaveCount(1);
  await expect(page.locator(".dock-divider")).toHaveCount(1);

  await pickMode(page, 2);
  await expect(page.locator(".dock-context")).toHaveCount(0);

  await pickMode(page, 3);
  await expect(page.locator(".dock-context")).toHaveCount(1);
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

test("my arts thumbnails copy the board canvases and never ask for a tile", async ({ page }) => {
  const errors = watchErrors(page);
  const requests = [];
  await openSeededBoard(page, { board: FIXTURE, onTileRequest: (url) => requests.push(url) });
  await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((tile) => !tile.hidden && tile.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
  const painted = requests.length;

  await page.locator(".dock-handle").hover();
  await page.getByRole("button", { name: "My arts" }).click();

  // Every row takes its picture from the board canvas already on screen.
  await expect(page.locator(".panel-thumb.is-ready")).toHaveCount(FIXTURE.arts.length);
  expect(requests.length, "opening My arts asks wplace for nothing").toBe(painted);

  const thumb = page.locator(".panel-thumb").first();
  await expect(thumb).toHaveAccessibleName(/^Update thumbnail for /);
  const size = await thumb.locator("canvas").evaluate((canvas) => [canvas.width, canvas.height]);
  expect(size).toEqual([88, 88]);

  // A click recaptures the current canvas, with the loading state visible in between.
  await thumb.click();
  await expect(thumb).toHaveClass(/is-loading/);
  await expect(thumb).not.toHaveClass(/is-loading/);
  expect(requests.length, "refreshing a thumbnail asks wplace for nothing").toBe(painted);
  expect(errors).toEqual([]);
});
