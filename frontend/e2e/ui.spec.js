import { expect, test } from "@playwright/test";
import { FIXTURE, openBoard, openEmptyBoard, openSeededBoard, openToolsPanel, watchErrors } from "./helpers.js";

// Phase 6 — the shared message slot, the first-run teaching state, and the 390px layout.

test("first run on an empty board teaches without bringing the panel out", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);

  await expect(page.locator(".wordmark")).toHaveText("Gridplace");
  await expect(page.locator(".empty-hints")).toBeVisible();
  await expect(page.locator(".empty-hints")).toContainText("drag to arrange");
  await expect(page.locator(".empty-hints")).toContainText("resize");
  await expect(page.locator(".empty-hints")).toContainText("compare");

  // On an empty board the panel stays shut on a first visit: the empty state owns the screen
  // (wordmark, hints, its own Add) and a 340-tall panel would cover it at small sizes.
  await expect(page.locator(".handle-zone")).toHaveAttribute("data-first-run", "");
  await expect(page.locator("[data-testid=\"tools-panel\"]")).toHaveCSS("opacity", "0");

  // Add is a real tool: the flag is written and the teaching state ends.
  await page.locator(".empty-add").click();
  await expect(page.getByRole("dialog", { name: "Add art" })).toBeVisible();
  await expect(page.locator(".handle-zone")).not.toHaveAttribute("data-first-run", "");
  await expect(page.locator(".empty-hints")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-hint-seen"))).toBe("1");

  // A reload remembers that the lesson happened.
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator(".handle-zone")).not.toHaveAttribute("data-first-run", "");
  await expect(page.locator(".empty-hints")).toHaveCount(0);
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

// One press standard for every theme, and no scrollbars from pressing: the Export/Import tiles
// used to translate 1-2px inside the exactly-fitting .modal-scroll, overflowing it by exactly
// the press distance (scrollbars flashing bottom+right), with per-theme durations/directions
// scattered across law files. The standard lives in modals.css now; nothing themeable remains.
for (const theme of ["atelier", "drafting", "pixel", "swiss", "retro"]) {
  test(`Export/Import press is the shared standard in ${theme} (no scrollbar flash)`, async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page);
    await page.evaluate(({ t }) => {
      localStorage.setItem("gridplace-theme", JSON.stringify({ v: 1, theme: t, mode: "light" }));
    }, { t: theme });
    await page.reload();
    await expect(page.locator(".art-tile")).toHaveCount(FIXTURE.arts.length);
    await openToolsPanel(page);
    await page.getByRole("button", { name: "Export or import board" }).click();
    await expect(page.getByRole("dialog", { name: "Export or import" })).toBeVisible();

    const btn = page.locator(".tile-btn").first();
    const box = await btn.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(150);
    const pressed = await page.evaluate(() => {
      const el = document.querySelector(".tile-btn");
      const s = getComputedStyle(el);
      const scrollEl = el.closest(".modal-scroll");
      return {
        transform: s.transform,
        // The standard is the token, not a number: --m-press is itself per-theme (40-80ms), so
        // compare the transform duration against this theme's own token value.
        duration: (() => {
          const props = s.transitionProperty.split(",").map((p) => p.trim());
          const durs = s.transitionDuration.split(",").map((d) => d.trim());
          const toMs = (v) => (v.endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000);
          const token = getComputedStyle(document.documentElement).getPropertyValue("--m-press").trim();
          return { got: toMs(durs[props.indexOf("transform")] ?? s.transitionDuration), token: toMs(token) };
        })(),
        scrollable: !!scrollEl,
        overflowAmount: scrollEl ? Math.max(scrollEl.scrollHeight - scrollEl.clientHeight, scrollEl.scrollWidth - scrollEl.clientWidth) : 0,
      };
    });
    await page.mouse.up();

    expect(pressed.transform, "the shared press travel applies").toContain("matrix(1, 0, 0, 1, 0, 1)");
    expect(pressed.duration.got, "the press runs on the shared --m-press token").toBe(pressed.duration.token);
    expect(pressed.scrollable, "pressable tiles never live inside a scroll region").toBe(false);
    expect(pressed.overflowAmount).toBe(0);
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  });
}

test("the rail, tools panel and drawer do not overlap at 390px", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);

  await openToolsPanel(page);
  const dock = await page.locator("[data-testid=\"tools-panel\"]").boundingBox();
  const rail = await page.locator(".status-rail").boundingBox();
  expect(dock).not.toBeNull();
  expect(rail).not.toBeNull();
  expect(dock.y, "the panel sits below the rail").toBeGreaterThan(rail.y + rail.height - 1);
  expect(dock.x).toBeGreaterThanOrEqual(0);
  expect(dock.x + dock.width).toBeLessThanOrEqual(390);
  expect(Math.abs(dock.height - 340), "the panel is 340px tall at this height too").toBeLessThanOrEqual(0.5);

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

// Phase 7 — the handle's tools: one 340x340 panel (scaled as a single square when the window
// is smaller than the panel plus its 12px breathing gap), opened and closed by clicking
// the handle. Three bands (create 72, layout 1fr, footer 56); the layout band is one frame: four
// arrangement tiles plus the chosen arrangement's own setting strip joined to its tile by the 2px
// connector. Band arithmetic: content 340 - 3 border - 20 padding = 317; layout band
// 317 - 72 - 56 - 16 gaps = 173; the quartet absorbs the 1fr and the strip stays 44px.

// The modes in the order the keys 1..4 pick them.
const MODES = ["grid", "sorted", "collage", "free"];

// One measurement of the panel, taken in the browser so the tests compare boxes, not rules.
async function readPanel(page) {
  return page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const panelEl = document.querySelector('[data-testid="tools-panel"]');
    const visible = (el) => {
      const strip = el.closest(".tp-strip");
      return el.getBoundingClientRect().width > 0 &&
        (!strip || getComputedStyle(strip).display !== "none");
    };
    const strips = [...panelEl.querySelectorAll(".tp-strip")];
    const shownStrip = strips.find((s) => getComputedStyle(s).display !== "none");
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      panel: box(panelEl),
      arr: panelEl.getAttribute("data-arr"),
      bands: {
        top: box(panelEl.querySelector(".tp-top")),
        group: box(panelEl.querySelector(".tp-group")),
        foot: box(panelEl.querySelector(".tp-foot")),
      },
      strip: shownStrip ? {
        for: shownStrip.getAttribute("data-for"), ...box(shownStrip), text: shownStrip.textContent.trim(),
      } : null,
      controls: [...panelEl.querySelectorAll("button")]
        .filter(visible)
        .map((el) => ({
          name: el.getAttribute("aria-label"), testid: el.getAttribute("data-testid"),
          text: el.textContent.trim(), ...box(el),
        })),
      modes: [...panelEl.querySelectorAll('[data-testid^="mode-"]')].map((el) => ({
        testid: el.getAttribute("data-testid"), pressed: el.getAttribute("aria-pressed"), ...box(el),
      })),
    };
  });
}

// Switches the arrangement with the number key the app documents, and waits for the board to say so.
async function pickMode(page, index) {
  await page.locator(".board").focus();
  await page.keyboard.press(String(index + 1));
  await expect(page.locator(".board")).toHaveClass(new RegExp(`\\bmode-${MODES[index]}\\b`));
}

// Switching with the keyboard ends the first-run state and closes the panel (the keyboard moving
// to the board takes it away); clicking the handle brings it back. No hover reveal any more.
async function revealPanel(page) {
  await openToolsPanel(page);
}

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const SMALL = { width: 320, height: 640 };

test("the panel is 340x340 in three bands and every visible control is at least 44px", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.setViewportSize(DESKTOP);

  for (const [index, mode] of MODES.entries()) {
    await pickMode(page, index);
    await revealPanel(page);
    const p = await readPanel(page);

    expect(Math.abs(p.panel.width - 340), `${mode}: panel is 340px wide (${p.panel.width})`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(p.panel.height - 340), `${mode}: panel is 340px tall (${p.panel.height})`).toBeLessThanOrEqual(0.5);
    expect(p.arr, `${mode}: data-arr follows the board`).toBe(mode);

    // Bands: create 72, footer 56, layout band takes the 173px between them; strips are 44.
    expect(Math.abs(p.bands.top.height - 72), `${mode}: create band is 72px`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(p.bands.foot.height - 56), `${mode}: footer band is 56px`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(p.bands.group.height - 173), `${mode}: layout band is 173px (${p.bands.group.height})`).toBeLessThanOrEqual(2);
    expect(p.strip, `${mode}: a strip is showing`).not.toBeNull();
    expect(p.strip.for, `${mode}: the showing strip is this arrangement's`).toBe(mode);
    expect(Math.abs(p.strip.height - 44), `${mode}: strip is 44px tall`).toBeLessThanOrEqual(1.5);

    // Every visible target — top cells, mode tiles, the strip control(s), Undo, Compare — is
    // at least 44px in both axes. The sorted segments share edges by design, but each is a
    // full-width third of the strip and the full 44px tall.
    for (const c of p.controls) {
      expect(c.width, `${mode}: ${c.testid ?? c.name} is at least 44px wide (${c.width})`).toBeGreaterThanOrEqual(43.5);
      expect(c.height, `${mode}: ${c.testid ?? c.name} is at least 44px tall (${c.height})`).toBeGreaterThanOrEqual(43.5);
    }
  }
  expect(errors).toEqual([]);
});

test("the panel is centred and never overflows the window at 1280, 390 and 320", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.setViewportSize(DESKTOP);
  for (const [index, mode] of MODES.entries()) {
    await pickMode(page, index);
    await revealPanel(page);
    const { panel, viewport } = await readPanel(page);
    const left = panel.left;
    const right = viewport.width - panel.right;
    expect(Math.abs(left - right),
      `${mode} panel: centred (${left}px left, ${right}px right)`).toBeLessThanOrEqual(1);
    expect(left, `${mode} panel: starts inside the screen`).toBeGreaterThanOrEqual(0);
    expect(right, `${mode} panel: ends inside the screen`).toBeGreaterThanOrEqual(0);
  }

  // The same panel on a phone: one square scaled to min(340px, 100vw - 24px) in both axes
  // (340 at 390 wide, 296 at 320), still centred and inside the window.
  for (const size of [PHONE, SMALL]) {
    await page.setViewportSize(size);
    await revealPanel(page);
    const { panel } = await readPanel(page);
    const left = panel.left;
    const right = size.width - panel.right;
    expect(Math.abs(left - right), `panel at ${size.width}px is centred (${left}px left, ${right}px right)`)
      .toBeLessThanOrEqual(1);
    expect(left, `panel at ${size.width}px starts inside the screen`).toBeGreaterThanOrEqual(0);
    expect(right, `panel at ${size.width}px ends inside the screen`).toBeGreaterThanOrEqual(0);
    const expected = Math.min(340, size.width - 24);
    expect(Math.abs(panel.width - expected),
      `panel at ${size.width}px is ${expected}px wide (${panel.width})`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(panel.height - expected), `panel at ${size.width}px is ${expected}px tall (${panel.height})`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(panel.width - panel.height), `panel at ${size.width}px stays square`).toBeLessThanOrEqual(1.5);
    expect(panel.top, `panel at ${size.width}px starts below the top edge`).toBeGreaterThanOrEqual(0);
    expect(panel.bottom, `panel at ${size.width}px ends above the bottom edge`).toBeLessThanOrEqual(size.height);
  }
  expect(errors).toEqual([]);
});

test("choosing an arrangement never moves the panel or the handle", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.setViewportSize(DESKTOP);
  const handle = page.locator('[data-testid="handle"]');

  await revealPanel(page);
  const first = await readPanel(page);
  const handleFirst = await handle.boundingBox();

  for (const mode of ["grid", "sorted", "collage", "free"]) {
    await page.locator(`[data-testid="mode-${mode}"]`).click();
    const p = await readPanel(page);
    expect(Math.abs(p.panel.left - first.panel.left),
      `${mode}: the panel starts where it always does`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(p.panel.top - first.panel.top), `${mode}: the panel keeps its top`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(p.panel.width - first.panel.width), `${mode}: the panel is as wide as it always is`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(p.panel.height - first.panel.height), `${mode}: the panel is as tall as it always is`).toBeLessThanOrEqual(0.5);
    const now = await handle.boundingBox();
    expect(Math.abs(now.x - handleFirst.x), `${mode}: the handle does not shift sideways`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(now.y - handleFirst.y), `${mode}: the handle does not shift down`).toBeLessThanOrEqual(0.5);
    // The four tiles keep their boxes in every arrangement too.
    for (const tile of p.modes) {
      const was = first.modes.find((m) => m.testid === tile.testid);
      expect(Math.abs(tile.left - was.left), `${mode}: ${tile.testid} keeps its left edge`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(tile.width - was.width), `${mode}: ${tile.testid} keeps its width`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(tile.height - was.height), `${mode}: ${tile.testid} keeps its height`).toBeLessThanOrEqual(0.5);
    }
  }
  expect(errors).toEqual([]);
});

test("each arrangement's strip says and does the right thing", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.setViewportSize(DESKTOP);
  await revealPanel(page);

  // Grid has no setting of its own: the strip is a plain "— none" chip, not a button at all.
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator('[data-testid="tools-panel"]')).toHaveAttribute("data-arr", "grid");
  const gridStrip = page.locator('.tp-strip[data-for="grid"]');
  await expect(gridStrip).toContainText("— none");
  await expect(gridStrip.locator("button")).toHaveCount(0);

  // Collage: Reshuffle carries the current seed in its name and in the visible seed chip;
  // pressing it increments both, and says nothing in the status rail (the chip is the feedback).
  await page.locator('[data-testid="mode-collage"]').click();
  const reshuffle = page.locator('[data-testid="reshuffle-btn"]');
  await expect(reshuffle).toBeEnabled();
  await expect(reshuffle).toContainText("Reshuffle");
  await expect(reshuffle).toHaveAccessibleName(/^New collage seed \d+/);
  const seedBefore = Number((await reshuffle.getAttribute("aria-label")).match(/\d+/)[0]);
  await expect(page.locator(".tp-seed")).toHaveText(`seed ${seedBefore}`);
  await reshuffle.click();
  await expect(reshuffle).toHaveAccessibleName(new RegExp(`^New collage seed ${seedBefore + 1}\\b`));
  await expect(page.locator(".tp-seed")).toHaveText(`seed ${seedBefore + 1}`);
  await expect(page.locator(".status-rail .toast")).toHaveCount(0);

  // Sorted: three segments, three glyphs, one pressed. Picking one presses it directly
  // (no cycling), and the other two release.
  await page.locator('[data-testid="mode-sorted"]').click();
  const segments = ["name", "newest", "size"].map((id) => page.locator(`[data-testid="sort-${id}"]`));
  const glyphs = [];
  for (const segment of segments) {
    await expect(segment).toBeVisible();
    glyphs.push(await segment.locator("svg").innerHTML());
  }
  expect(new Set(glyphs).size, "each order has a glyph of its own").toBe(3);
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

test("the panel stays open until asked, however long the pointer rests elsewhere", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const view = page.viewportSize();
  const panel = page.locator("[data-testid=\"tools-panel\"]");

  // End the first-run teaching state with a tool (tidy); the panel steps away as the keyboard
  // takes the board. Then open it properly with the handle.
  await page.locator(".board").focus();
  await page.keyboard.press("t");
  await expect(page.locator(".handle-zone")).not.toHaveAttribute("data-first-run", "");
  await revealPanel(page);

  // No hover reveal and no auto-hide: resting in the middle of the board for well past the old
  // grace timer leaves the panel exactly where it was, still out of inert.
  await page.mouse.move(view.width / 2, view.height / 2);
  await page.waitForTimeout(1200);
  await expect(panel).toHaveCSS("opacity", "1");
  const openState = await page.evaluate(() => {
    const el = document.querySelector(".tools-wrap");
    return { inert: el.inert, ariaHidden: el.getAttribute("aria-hidden") };
  });
  expect(openState, "live while open").toEqual({ inert: false, ariaHidden: "false" });

  // One click on the handle is the way out: closed, hidden, inert and out of the tree.
  await page.locator("[data-testid=\"handle\"]").click();
  await expect(panel).toHaveCSS("opacity", "0");
  await expect(panel).toHaveCSS("visibility", "hidden");
  const wrapState = await page.evaluate(() => {
    const el = document.querySelector(".tools-wrap");
    return { inert: el.inert, ariaHidden: el.getAttribute("aria-hidden") };
  });
  expect(wrapState, "inert and out of the tree at rest").toEqual({ inert: true, ariaHidden: "true" });
  expect(errors).toEqual([]);
});

test("first run with arts leaves the panel out until a tool is used", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const panel = page.locator("[data-testid=\"tools-panel\"]");

  await expect(page.locator(".handle-zone")).toHaveAttribute("data-first-run", "");
  await expect(panel).toHaveCSS("opacity", "1");
  await expect(panel).toBeInViewport();

  // Compare is a tool: using it ends the teaching state and the panel steps away.
  await page.locator('[data-testid="compare-btn"]').click();
  await expect(page.locator(".handle-zone")).not.toHaveAttribute("data-first-run", "");
  await expect(panel).toHaveCSS("opacity", "0");
  expect(errors).toEqual([]);
});

// The handle stays visible while the panel is open — it is the close affordance — and it is in
// exactly the same place as when the panel was shut. One click closes the panel.
test("the handle stays visible while the panel is open and one click closes it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(DESKTOP);
  await openBoard(page);

  // End first-run so the panel starts shut, and measure the handle's box.
  await pickMode(page, 3);   // free
  const handle = page.locator('[data-testid="handle"]');
  const closed = await handle.boundingBox();

  await revealPanel(page);
  await expect(handle).toBeVisible();
  const open = await handle.boundingBox();
  expect(Math.abs(open.x - closed.x), "the handle does not shift sideways when the panel opens").toBeLessThanOrEqual(0.5);
  expect(Math.abs(open.y - closed.y), "the handle does not shift down when the panel opens").toBeLessThanOrEqual(0.5);
  expect(Math.abs(open.width - closed.width), "the handle keeps its width").toBeLessThanOrEqual(0.5);
  expect(Math.abs(open.height - closed.height), "the handle keeps its height").toBeLessThanOrEqual(0.5);

  // Slow pointer travel changes nothing now: no hover to lose, no bridge to cross.
  const panel = page.locator('[data-testid="tools-panel"]');
  await page.mouse.move(open.x + open.width / 2, open.y + open.height / 2, { steps: 10 });
  const setting = page.locator('[data-testid="setting-btn"]');
  const s = await setting.boundingBox();
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2, { steps: 20 });
  await page.waitForTimeout(300);
  await expect(panel).toHaveCSS("opacity", "1");

  // A tile click still works and keeps the panel out; then one handle click closes it.
  await page.locator('[data-testid="mode-grid"]').click();
  await expect(page.locator(".board")).toHaveClass(/\bmode-grid\b/);
  await expect(panel).toHaveCSS("opacity", "1");
  await handle.click();
  await expect(panel).toHaveCSS("opacity", "0");
  expect(await page.evaluate(() => {
    const el = document.querySelector(".tools-wrap");
    return { inert: el.inert, ariaHidden: el.getAttribute("aria-hidden") };
  }), "closed for good after one click").toEqual({ inert: true, ariaHidden: "true" });
  expect(errors).toEqual([]);
});

test("the panel fits 320x640 and landscape 844x390 scaled as one square, targets scaled with it", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  for (const size of [{ width: 320, height: 640 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await revealPanel(page);
    const p = await readPanel(page);
    expect(p.panel.left, `panel inside ${size.width}x${size.height} on the left`).toBeGreaterThanOrEqual(0);
    expect(p.panel.right, `panel inside ${size.width}x${size.height} on the right`).toBeLessThanOrEqual(size.width + 0.5);
    expect(p.panel.top, `panel inside ${size.width}x${size.height} at the top`).toBeGreaterThanOrEqual(0);
    expect(p.panel.bottom, `panel inside ${size.width}x${size.height} at the bottom`).toBeLessThanOrEqual(size.height + 0.5);
    expect(Math.abs(p.panel.width - p.panel.height), `panel stays square at ${size.width}x${size.height}`).toBeLessThanOrEqual(1.5);
    // Targets shrink with the panel: 44px at scale 1 becomes 44*scale, never below 24px here.
    const scale = p.panel.width / 340;
    const floor = Math.max(23.5, 44 * scale - 0.5);
    for (const c of p.controls) {
      expect(c.width, `${size.width}x${size.height}: ${c.testid ?? c.name} at least ${floor}px wide (${c.width})`)
        .toBeGreaterThanOrEqual(floor);
      expect(c.height, `${size.width}x${size.height}: ${c.testid ?? c.name} at least ${floor}px tall (${c.height})`)
        .toBeGreaterThanOrEqual(floor);
    }
  }
  expect(errors).toEqual([]);
});


test("delete all is one centred line at 390px", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  await openBoard(page);

  // The tools wait out in the open on a first visit, so the drawer opens without hovering first.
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

  await openToolsPanel(page);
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
    await openToolsPanel(page);
  };

  // Add art: a card centred in the screen, not a sheet hanging off the bottom edge.
  await showDock();
  await page.getByRole("button", { name: "Add art" }).click();
  const add = page.getByRole("dialog", { name: "Add art" });
  await expect(add).toBeVisible();
  await page.waitForTimeout(300);   // the pop entrance (translateY 6px) settles; measure the rest pose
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
  await page.waitForTimeout(300);   // settle the pop entrance before measuring (as above)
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

  await openToolsPanel(page);
  await page.getByRole("button", { name: "My arts" }).click();
  const panel = page.locator(".panel");
  await expect(panel).toHaveClass(/open/);
  await expect(panel).toHaveCSS("opacity", "1");

  // Move off the tools button: the pointer would otherwise rest over the foot and light its hover.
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

// On a touch screen the handle is a real square and it stays visible while the panel is open —
// it is the way out — so its grip icon must be there the moment the square is.
test.describe("touch handle", () => {
  test.use({ hasTouch: true });

  test("the grip icon is there while the panel is open on a tap", async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(PHONE);
    await openEmptyBoard(page);   // empty board: the panel starts shut, the empty state teaches

    await page.locator('[data-testid="handle"]').tap();
    await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "1");
    await page.getByRole("button", { name: "My arts" }).tap();
    await expect(page.locator(".panel")).toHaveClass(/open/);

    const handle = await page.evaluate(() => {
      const el = document.querySelector(".handle");
      const bars = el.querySelector(".handle-bars");
      const icon = bars.querySelector("svg") ?? bars;
      const box = icon.getBoundingClientRect();
      return {
        hoverNone: matchMedia("(hover: none)").matches,
        handleOpacity: getComputedStyle(el).opacity,
        display: getComputedStyle(icon).display,
        width: box.width,
        height: box.height,
      };
    });
    expect(handle.hoverNone, "the test runs with a touch pointer").toBe(true);
    expect(handle.display).toBe("block");
    expect(handle.handleOpacity, "the square itself does not fade while the panel is out").toBe("1");
    expect(handle.width).toBeGreaterThan(0);
    expect(handle.height).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});
