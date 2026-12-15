import { expect, test } from "@playwright/test";
import { FIXTURE, findGrabbableTile, openBoard, openEmptyBoard, tileStyle, watchErrors } from "./helpers.js";

const COUNT = FIXTURE.arts.length;
// Long enough that the prompt has to clip it: one unbroken run, the shape that used to spill out.
const LONG_NAME = "82212_wplace_0.41823529411764704x_20260721T1155_wplace_dithered_20260721T1911_wplace.png";
const named = { ...FIXTURE, arts: FIXTURE.arts.map((art) => ({ ...art, name: LONG_NAME })) };

test("restores the real board from a backup file", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);
  await expect(page.locator(".board-empty")).toBeVisible();

  // The dock hides itself; moving the mouse to the bottom edge brings it back.
  await page.locator(".dock-handle").hover();
  await page.getByRole("button", { name: "Export or import board" }).click();
  await page.locator('.modal input[type="file"]').setInputFiles({
    name: "gridplace-board-2026-12-11.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(FIXTURE)),
  });

  await expect(page.getByRole("dialog", { name: "Restore backup" })).toBeVisible();
  await expect(page.locator(".upload-row")).toHaveCount(COUNT);
  await page.getByRole("button", { name: `Add ${COUNT}` }).click();

  await expect(page.locator(".art-tile")).toHaveCount(COUNT);
  await expect(page.locator(".upload-row")).toHaveCount(0);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")));
  expect(saved.arts).toHaveLength(COUNT);
  expect(saved.ratio).toBeCloseTo(FIXTURE.ratio, 6);
  expect(saved.layout).not.toBeNull();
  expect(errors).toEqual([]);
});

test("dragging an art changes the free layout and undo asks before leaving it", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page, named);

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).layout);
  const spot = await findGrabbableTile(page);
  const was = await tileStyle(page, spot.id);

  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 160, spot.y + 110, { steps: 12 });
  await page.mouse.up();

  await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toBeEnabled();
  const now = await tileStyle(page, spot.id);
  expect(now.transform).not.toBe(was.transform);
  await expect.poll(() =>
    page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).layout),
  ).not.toEqual(before);

  // Another arrangement doesn't show the free layout, so undoing a move in it has to ask first.
  await page.keyboard.press("m");
  await expect(page.locator(".board")).toHaveClass(/mode-grid/);
  await page.keyboard.press("Control+z");

  const prompt = page.locator(".undo-prompt.open");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Go to free layout?");

  // The body names the change once, mute verb plus the art, with no arrangement prefix.
  const detail = prompt.locator(".status-text span");
  await expect(detail).toContainText("Moved");
  await expect(detail).not.toContainText("free layout:");

  // The confirm step is its arrow alone: the name lives in the label and the hover title.
  const confirm = page.getByRole("button", { name: "Go to free layout" });
  await expect(confirm).toHaveAttribute("title", "Go to free layout");
  await expect(confirm.locator("svg")).toHaveCount(1);
  expect((await confirm.innerText()).trim(), "the confirm button carries no text").toBe("");
  const confirmBox = await confirm.boundingBox();
  expect(confirmBox).not.toBeNull();
  expect(Math.abs(confirmBox.width - confirmBox.height), "the icon-only button is square").toBeLessThanOrEqual(0.5);

  // Nothing inside the plate spills past its edge, however long the art's name is.
  const spills = await prompt.evaluate((el) => {
    const plate = el.getBoundingClientRect();
    return [...el.children]
      .map((child) => child.getBoundingClientRect())
      .filter((r) => r.left < plate.left - 1 || r.right > plate.right + 1)
      .map((r) => `${r.left.toFixed(1)}..${r.right.toFixed(1)} outside ${plate.left.toFixed(1)}..${plate.right.toFixed(1)}`);
  });
  expect(spills, "every part of the prompt sits inside its box").toEqual([]);

  // The plate itself stays inside the rail, not just its children inside the plate.
  const widths = await page.evaluate(() => {
    const plate = document.querySelector(".undo-prompt").getBoundingClientRect();
    const rail = document.querySelector(".status-rail").getBoundingClientRect();
    return { plate: plate.width, rail: rail.width, left: plate.left, right: plate.right, window: window.innerWidth };
  });
  expect(widths.plate, "the prompt fits the rail").toBeLessThanOrEqual(widths.rail + 0.5);
  expect(widths.left).toBeGreaterThanOrEqual(0);
  expect(widths.right).toBeLessThanOrEqual(widths.window);

  // Esc closes only the question: the grid stays, the board stays, and the page is not left.
  await page.keyboard.press("Escape");
  await expect(prompt).toHaveCount(0);
  await expect(page.locator(".board")).toHaveClass(/mode-grid/);
  await expect(page.locator(".art-tile")).toHaveCount(COUNT);
  await expect(page).toHaveURL(/\/$/);

  // Back in the free layout the same undo can run, and it puts the art back.
  await page.keyboard.press("4");
  await expect(page.locator(".board")).toHaveClass(/mode-free/);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".toast")).toContainText("Undid: Move / resize");
  await expect(page.locator(".undo-prompt.open")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("resizing from a corner updates the saved layout", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const spot = await findGrabbableTile(page);
  await page.mouse.move(spot.x, spot.y);   // hovering shows the corner grips
  const handle = page.locator('.resize-handle[data-corner="br"].on');
  await expect(handle).toBeVisible();
  const grip = await handle.boundingBox();
  expect(grip).not.toBeNull();

  const was = await tileStyle(page, spot.id);
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 90, grip.y + grip.height / 2 + 70, { steps: 12 });
  await page.mouse.up();

  await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toBeEnabled();
  const now = await tileStyle(page, spot.id);
  expect(now.width).not.toBe(was.width);
  expect(errors).toEqual([]);
});

// Every corner can resize, and dragging a corner outwards always makes the art bigger.
for (const [corner, dx, dy] of [["br", 70, 60], ["bl", -70, 60], ["tr", 70, -60], ["tl", -70, -60]]) {
  test(`resizing from the ${corner} corner makes the art bigger`, async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page);

    const spot = await findGrabbableTile(page);
    await page.mouse.move(spot.x, spot.y);
    const handle = page.locator(`.resize-handle[data-corner="${corner}"].on`);
    await expect(handle).toBeVisible();
    const grip = await handle.boundingBox();
    expect(grip).not.toBeNull();

    const was = await tileStyle(page, spot.id);
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2 + dx, grip.y + grip.height / 2 + dy, { steps: 10 });
    await page.mouse.up();

    await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toBeEnabled();
    const now = await tileStyle(page, spot.id);
    expect(parseFloat(now.width), `${corner}: wider`).toBeGreaterThan(parseFloat(was.width));
    expect(parseFloat(now.height), `${corner}: taller`).toBeGreaterThan(parseFloat(was.height));
    expect(errors).toEqual([]);
  });
}

test("a drag after the window changes shape does not shrink the saved board", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  // The saved layout was made for its own board shape. Keep the shape and every tile's width.
  const savedBefore = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")));
  const widths = await page.evaluate(() => Object.fromEntries(
    [...document.querySelectorAll(".art-tile")].map((el) => [el.dataset.id, parseFloat(el.style.width)]),
  ));
  const watcher = await findGrabbableTile(page);

  // Turn a phone portrait. The board is only shown refitted; the saved layout must not move.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => parseFloat((await tileStyle(page, watcher.id)).width))
    .not.toBe(widths[watcher.id]);
  // The refit writes the new transforms straight to the DOM. A window shape can arrive as more than
  // one resize (WebKit sends width and height separately and the board refits after the last), so wait
  // until the tiles have stopped moving rather than for a fixed number of frames: the rects read
  // below must be the ones the browser will hit-test against.
  await page.evaluate(() => new Promise((done) => {
    // Longer than the board's 150 ms resize settle, so the refit itself is inside the window too.
    const started = performance.now();
    let prev = "";
    let same = 0;
    const frame = () => {
      const now = [...document.querySelectorAll(".art-tile")]
        .map((el) => { const r = el.getBoundingClientRect(); return `${r.left},${r.top},${r.width},${r.height}`; })
        .join("|");
      same = now === prev ? same + 1 : 0;
      prev = now;
      if (same >= 3 && performance.now() - started > 400) done();
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));

  // Grab the largest art whose middle is actually hittable in the narrow window: the dock and the
  // status slot sit over the board, and a stale rect after the resize would press on nothing.
  const portrait = await page.evaluate(() => {
    let best = null;
    for (const el of document.querySelectorAll(".art-tile")) {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) continue;
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
      if (x < 0 || y < 0 || x > innerWidth - 1 || y > innerHeight - 1) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !hit.closest(`.art-tile[data-id="${CSS.escape(el.dataset.id)}"]`)) continue;
      if (!best || r.width * r.height > best.area) best = { id: el.dataset.id, x, y, area: r.width * r.height };
    }
    return best;
  });
  expect(portrait, "a hittable art in portrait").not.toBeNull();
  // Stay well inside the window so the drop point is not on the board's edge.
  const to = {
    x: Math.max(8, Math.min(portrait.x + 40, 390 - 8)),
    y: Math.max(8, Math.min(portrait.y + 80, 844 - 8)),
  };

  const layoutBefore = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).layout);
  await page.mouse.move(portrait.x, portrait.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("gridplace-board")).layout)).not.toEqual(layoutBefore);

  // The commit was mapped back into the saved board's shape, not the phone's.
  const savedAfter = await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")));
  expect(savedAfter.ratio).toBeCloseTo(savedBefore.ratio, 6);

  // And turning the window back does not leave the board a fraction of its former size.
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(async () => parseFloat((await tileStyle(page, portrait.id)).width))
    .toBeGreaterThan(widths[portrait.id] * 0.7);
  expect(errors).toEqual([]);
});

test("a drag paints on the DOM without re-rendering React, and drops once", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const spot = await findGrabbableTile(page);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  const atStart = Number(await page.locator(".board").getAttribute("data-renders"));

  // A dozen moves are a dozen layout solves. Each one repaints the tiles directly; if any of them
  // went through React the board would have rendered again.
  for (let i = 1; i <= 12; i++) await page.mouse.move(spot.x + i * 12, spot.y + i * 8);
  const duringDrag = Number(await page.locator(".board").getAttribute("data-renders"));
  expect(duringDrag, "no React render while the finger is down").toBe(atStart);

  await page.mouse.up();
  await expect.poll(async () =>
    Number(await page.locator(".board").getAttribute("data-renders")),
  ).toBeGreaterThan(atStart);
  expect(Number(await page.locator(".board").getAttribute("data-renders")), "one commit, not one per frame")
    .toBeLessThanOrEqual(atStart + 3);
  expect(errors).toEqual([]);
});

test("Escape abandons a drag and saves nothing", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const before = await page.evaluate(() => localStorage.getItem("gridplace-board"));
  const spot = await findGrabbableTile(page);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 160, spot.y + 110, { steps: 10 });
  await page.keyboard.press("Escape");
  await page.mouse.up();

  await page.waitForTimeout(300);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-board"))).toBe(before);
  await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toBeDisabled();
  expect(errors).toEqual([]);
});

test("losing the window abandons a drag and saves nothing", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const before = await page.evaluate(() => localStorage.getItem("gridplace-board"));
  const spot = await findGrabbableTile(page);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 160, spot.y + 110, { steps: 10 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();

  await page.waitForTimeout(300);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-board"))).toBe(before);
  await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toBeDisabled();
  expect(errors).toEqual([]);
});

test("a finger drags an art too", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "touch input is driven through CDP");
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await openBoard(page);

  const spot = await findGrabbableTile(page);
  const before = await tileStyle(page, spot.id);
  const client = await page.context().newCDPSession(page);
  const point = (x, y) => [{ x, y, radiusX: 2, radiusY: 2, force: 1, id: 1 }];
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(spot.x, spot.y) });
  for (let i = 1; i <= 10; i++) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(spot.x + i * 14, spot.y + i * 9) });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

  await expect.poll(async () => (await tileStyle(page, spot.id)).transform).not.toBe(before.transform);
  await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toBeEnabled();
  expect(errors).toEqual([]);
});

test("keyboard zoom goes in with Enter and out with Esc", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("Tab");     // first art in reading order
  await page.keyboard.press("Enter");   // zoom to it

  // The name flashes for 1.5 s from the moment Enter is pressed, so check it before the slower
  // zoom assertions (the badge only shows the final percentage once the glide has started).
  await expect(page.locator(".name-flash.on")).not.toHaveCount(0);
  await expect(page.locator(".name-flash")).toHaveText(/\S/);
  await expect(page.locator(".zoom-reset")).toHaveText(/%$/);
  await expect(page.locator(".board")).toHaveAttribute("data-focus", "");

  await page.keyboard.press("Escape");
  await expect(page.locator(".zoom-reset")).toHaveText("");
  await expect.poll(() => page.evaluate(() => document.querySelector(".board").hasAttribute("data-focus"))).toBe(false);
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

test("Compare mounts an overlay per art and takes them away again", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: "Compare recent changes", includeHidden: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".change-layer")).toHaveCount(COUNT);
  await expect(page.locator(".toast")).toContainText("Cyan shows pixels that changed");

  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: "Compare recent changes", includeHidden: true })).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".change-layer")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a reload does not leave a phantom Back layer behind", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("l");
  await expect(page.locator(".panel")).toHaveClass(/open/);
  expect(await page.evaluate(() => history.state)).toEqual({ gridplace: "back-guard" });

  // The panel is gone after a reload, so its history guard must not swallow the first Back press.
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(COUNT);
  await expect.poll(() => page.evaluate(() => history.state)).toBeNull();
  expect(errors).toEqual([]);
});

test("a portrait screen suggests the one-click fit, and the chip does it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);

  // The saved free layout was made for a wide window, so it fills only a slice of a tall one.
  await expect(page.locator(".toast")).toContainText(/fills \d+% of this screen/);

  const chip = page.locator(".dock-context");
  await expect(chip).toContainText("Fit");
  await expect(chip).toHaveAttribute("data-tip", /fills \d+% now/);
  await page.locator(".dock-handle").hover();
  await chip.click();

  await expect(chip).toContainText("Tidy");
  await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toBeEnabled();
  expect(errors).toEqual([]);
});
