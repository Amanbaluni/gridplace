import { expect, test } from "@playwright/test";
import { FIXTURE, findGrabbableTile, openBoard, openEmptyBoard, openToolsPanel, tileStyle, watchErrors } from "./helpers.js";

const COUNT = FIXTURE.arts.length;
// Long enough that the prompt has to clip it: one unbroken run, the shape that used to spill out.
const LONG_NAME = "82212_wplace_0.41823529411764704x_20260721T1155_wplace_dithered_20260721T1911_wplace.png";
const named = { ...FIXTURE, arts: FIXTURE.arts.map((art) => ({ ...art, name: LONG_NAME })) };

// A sparse board for gesture tests that need genuine free space: placed arts are locked, so a
// resize or drag on the packed fixture board correctly refuses to grow into a neighbour. Here
// the first art sits mid-board with empty room on every side (cells shaped to the arts, so the
// drawn art fills its cell and growing the cell grows the art).
function sparseBoard() {
  const ratio = 16 / 9;
  const picked = FIXTURE.arts.filter((a) => a.width / a.height >= 0.7 && a.width / a.height <= 1.6).slice(0, 3);
  expect(picked.length, "three near-square fixture arts for the sparse board").toBe(3);
  const arts = picked.map((a, i) => ({ ...a, _id: `sparse-${i}`, name: `Sparse ${i}` }));
  const cell = (art, x, y, h) => [x, y, (h * (art.width / art.height)) / ratio, h];
  const leaf = (art, r) => ({ id: art._id, a: art.width / art.height, r });
  const layout = {
    dir: "h", f: 0.5,
    a: leaf(arts[0], cell(arts[0], 0.18, 0.15, 0.4)),
    b: {
      dir: "h", f: 0.5,
      a: leaf(arts[1], cell(arts[1], 0.6, 0.42, 0.38)),
      b: leaf(arts[2], cell(arts[2], 0.08, 0.74, 0.18)),
    },
  };
  return { type: "gridplace-board", version: 1, arts, layout, ratio };
}

test("restores the real board from a backup file", async ({ page }) => {
  const errors = watchErrors(page);
  await openEmptyBoard(page);
  await expect(page.locator(".board-empty")).toBeVisible();

  // On an empty board the panel starts shut; clicking the handle brings it out.
  await page.locator('[data-testid="handle"]').click();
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

  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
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

// The ghost is repainted by DragSession every frame, so it must snap: no transition on its
// geometry, a translucent fill in every skin (atelier light's --accent-soft is opaque hex), and
// its on-screen rect already at the landing spot the moment a repaint lands — no glide to wait out.
test("the drag ghost snaps to its landing spot with a translucent fill", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const ghostState = () => page.evaluate(() => {
    const ghost = document.querySelector(".art-ghost");
    const view = document.querySelector(".board-view");
    const cs = getComputedStyle(ghost);
    const parts = getComputedStyle(view).transform === "none"
      ? [1, 0, 0, 1, 0, 0]
      : getComputedStyle(view).transform.match(/[\d.-]+/g).map(Number);
    const [, x, y] = /translate\(([\d.-]+)px,\s*([\d.-]+)px\)/.exec(ghost.style.transform) || [];
    const rect = ghost.getBoundingClientRect();
    return {
      hidden: ghost.hidden,
      transform: ghost.style.transform,
      durations: cs.transitionDuration.split(",").map((d) => d.trim()),
      background: cs.backgroundColor,
      borderStyle: cs.borderTopStyle,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      expected: {
        left: parts[4] + Number(x) * parts[0],
        top: parts[5] + Number(y) * parts[3],
        width: parseFloat(ghost.style.width) * parts[0],
        height: parseFloat(ghost.style.height) * parts[3],
      },
    };
  });

  const spot = await findGrabbableTile(page);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 140, spot.y + 100, { steps: 10 });
  await expect.poll(async () => (await ghostState()).hidden, { timeout: 5_000 }).toBe(false);
  const first = await ghostState();

  // Drag the other way: the landing cell (and so the ghost's inline rect) must change.
  await page.mouse.move(spot.x - 120, spot.y - 80);
  await expect.poll(async () => (await ghostState()).transform, { timeout: 5_000 }).not.toBe(first.transform);
  const state = await ghostState();
  await page.mouse.up();

  expect(state.durations, "the ghost never transitions its geometry").toEqual(["0s"]);
  // Chromium serializes a color-mix() fill as color(srgb … / α), not rgba(…): accept either form.
  const alpha = /rgba\(([^)]+)\)/.exec(state.background)?.[1].split(",").map((v) => Number(v.trim()))[3]
    ?? Number(/\/\s*([\d.]+)\s*\)?$/.exec(state.background)?.[1]);
  expect(alpha, "the ghost fill is translucent, so the art beneath stays visible").toBeCloseTo(0.16, 1);
  expect(state.borderStyle, "the solid accent border carries the highlight").toBe("solid");
  for (const key of ["left", "top", "width", "height"]) {
    expect(Math.abs(state.rect[key] - state.expected[key]), `ghost ${key} is already at its landing spot`).toBeLessThanOrEqual(1.5);
  }
  expect(errors).toEqual([]);
});

// The ghost must show exactly where the art lands: its inline rect (board-view coordinates,
// the same space the tiles live in) equals the dropped tile's rect. Regression: the ghost was
// fed W-unit boxes where fractions belong and floated ~a board-ratio too far right.
test("the drag ghost sits exactly on the landing spot the drop commits", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page, sparseBoard());
  const spot = await findGrabbableTile(page);

  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 160, spot.y + 110, { steps: 12 });
  await expect.poll(async () => page.evaluate(() => !document.querySelector(".art-ghost")?.hidden), { timeout: 5_000 }).toBe(true);
  const ghost = await page.evaluate(() => {
    const el = document.querySelector(".art-ghost");
    const [, x, y] = /translate\(([\d.-]+)px,\s*([\d.-]+)px\)/.exec(el.style.transform) || [];
    return { x: Number(x), y: Number(y), w: parseFloat(el.style.width), h: parseFloat(el.style.height) };
  });
  await page.mouse.up();

  await expect.poll(async () => {
    const s = await tileStyle(page, spot.id);
    const [, x, y] = /translate\(([\d.-]+)px,\s*([\d.-]+)px\)/.exec(s?.transform ?? "") || [];
    if (!x) return false;
    return Math.abs(Number(x) - ghost.x) <= 1.5 && Math.abs(Number(y) - ghost.y) <= 1.5
      && Math.abs(parseFloat(s.width) - ghost.w) <= 1.5 && Math.abs(parseFloat(s.height) - ghost.h) <= 1.5;
  }, { timeout: 5_000 }).toBe(true);
  expect(errors).toEqual([]);
});

// Locked layout: dragging an art onto a neighbour never moves the neighbour. With no fitting
// gap in the zone around the art the ghost stays on the art and turns red, and dropping
// reverts the drag whole.
test("dragging onto a neighbour turns the ghost red, moves nothing else, and reverts", async ({ page }) => {
  const errors = watchErrors(page);
  const sparse = sparseBoard();
  await openBoard(page, sparse);
  const [bigId, , targetId] = sparse.arts.map((a) => a._id);
  // the smallest art centred inside the biggest: every snap shift still overlaps, and the
  // nearest free space outside the big art is far beyond the 14px zone on every side
  const target = await page.locator(`.art-tile[data-id="${targetId}"]`).boundingBox();
  const other = await page.locator(`.art-tile[data-id="${bigId}"]`).boundingBox();
  expect(target && other, "both tiles hittable").toBeTruthy();
  const otherBefore = await tileStyle(page, bigId);
  const targetBefore = await tileStyle(page, targetId);
  const savedBefore = await page.evaluate(() => localStorage.getItem("gridplace-board"));

  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await page.mouse.down();
  await page.mouse.move(other.x + other.width / 2, other.y + other.height / 2, { steps: 12 });
  await expect.poll(async () => page.evaluate(() =>
    document.querySelector(".art-ghost")?.classList.contains("invalid")), { timeout: 5_000 }).toBe(true);
  // red means the ghost is on the art: its rect is the tile's rect at the pointer
  const onArt = await page.evaluate((id) => {
    const parse = (el) => {
      const [, x, y] = /translate\(([\d.-]+)px,\s*([\d.-]+)px\)/.exec(el?.style.transform ?? "") || [];
      return x === undefined ? null : { x: Number(x), y: Number(y), w: parseFloat(el.style.width), h: parseFloat(el.style.height) };
    };
    const ghost = parse(document.querySelector(".art-ghost"));
    const tile = parse(document.querySelector(`.art-tile[data-id="${CSS.escape(id)}"]`));
    return ghost && tile && Math.abs(ghost.x - tile.x) <= 2 && Math.abs(ghost.y - tile.y) <= 2
      && Math.abs(ghost.w - tile.w) <= 2 && Math.abs(ghost.h - tile.h) <= 2;
  }, targetId);
  expect(onArt, "the red ghost sits exactly on the dragged art").toBe(true);
  await page.mouse.up();

  await expect.poll(async () => (await tileStyle(page, targetId)).transform).toBe(targetBefore.transform);
  expect(await tileStyle(page, bigId), "the neighbour never moved").toEqual(otherBefore);
  expect(await page.evaluate(() => localStorage.getItem("gridplace-board"))).toBe(savedBefore);
  await expect(page.locator('[data-testid="undo-btn"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

// Locked layout: an add that fits no existing gap (even at the minimum size) is refused in the
// dialog itself — the row is marked, the warning shows, and Add stays locked.
test("adding an art with no free space on the board is refused in the dialog", async ({ page }) => {
  const errors = watchErrors(page);
  const cover = FIXTURE.arts[0];
  const full = {
    type: "gridplace-board", version: 1, ratio: 16 / 9,
    arts: [{ ...cover, _id: "full-cover", name: "Full cover" }],
    layout: { id: "full-cover", a: cover.width / cover.height, r: [0, 0, 1, 1] },
  };
  await openBoard(page, full);

  const incoming = { ...FIXTURE.arts[5], _id: "no-space-new", name: "New art" };
  const backup = { type: "gridplace-board", version: 1, arts: [incoming], layout: null, ratio: 16 / 9 };
  await openToolsPanel(page);
  await page.getByRole("button", { name: "Export or import board" }).click();
  await page.locator('.modal input[type="file"]').setInputFiles({
    name: "more-arts.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
  });

  await expect(page.getByRole("dialog", { name: "Restore backup" })).toBeVisible();
  await expect(page.locator(".upload-row")).toContainText("No space on the board");
  await expect(page.locator(".upload-memory-warning")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add 0", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gridplace-board")).arts.length)).toBe(1);
  expect(errors).toEqual([]);
});

test("resizing from a corner updates the saved layout", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page, sparseBoard());
  // the first-run panel starts open over the board's bottom centre — over this art's br grip
  await page.locator('[data-testid="handle"]').click();
  await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "0");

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

  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
  const now = await tileStyle(page, spot.id);
  expect(now.width).not.toBe(was.width);
  expect(errors).toEqual([]);
});

// Every corner can resize, and dragging a corner outwards always makes the art bigger.
for (const [corner, dx, dy] of [["br", 70, 60], ["bl", -70, 60], ["tr", 70, -60], ["tl", -70, -60]]) {
  test(`resizing from the ${corner} corner makes the art bigger`, async ({ page }) => {
    const errors = watchErrors(page);
    await openBoard(page, sparseBoard());
    // the first-run panel starts open over the board's bottom centre — over this art's br grip
    await page.locator('[data-testid="handle"]').click();
    await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "0");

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

    await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
    const now = await tileStyle(page, spot.id);
    expect(parseFloat(now.width), `${corner}: wider`).toBeGreaterThan(parseFloat(was.width));
    expect(parseFloat(now.height), `${corner}: taller`).toBeGreaterThan(parseFloat(was.height));
    expect(errors).toEqual([]);
  });
}

// Regression: on the packed fixture board some corners carry sub-EPS dust overlaps between
// neighbours; resize feasibility must tolerate those (engine EPS) or shrink from such a corner
// silently does nothing.
test("resizing a corner inwards shrinks the art on the packed fixture board", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  await page.locator('[data-testid="handle"]').click();
  await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "0");

  const spot = await findGrabbableTile(page);
  await page.mouse.move(spot.x, spot.y);
  const handle = page.locator('.resize-handle[data-corner="br"].on');
  await expect(handle).toBeVisible();
  const grip = await handle.boundingBox();
  expect(grip).not.toBeNull();
  const was = await tileStyle(page, spot.id);
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 70, grip.y + grip.height / 2 - 50, { steps: 12 });
  await page.mouse.up();

  await expect.poll(async () => parseFloat((await tileStyle(page, spot.id)).width)).toBeLessThan(parseFloat(was.width) - 5);
  expect(errors).toEqual([]);
});

test("a drag after the window changes shape does not shrink the saved board", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page, sparseBoard());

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
  await expect(page.locator('[data-testid="undo-btn"]')).toBeDisabled();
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
  await expect(page.locator('[data-testid="undo-btn"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

test("a finger drags an art too", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "touch input is driven through CDP");
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await openBoard(page);

  // At this height the first-run panel covers most of the board, so put it away first
  // (one handle click); a touch that lands on the panel never reaches the art under it.
  await page.locator('[data-testid="handle"]').click();
  await expect(page.locator('[data-testid="tools-panel"]')).toHaveCSS("opacity", "0");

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
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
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

test("Space emulates the handle (tap toggles panel, hold opens themes); Alt+T/Alt+L cycle instantly", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const panel = page.locator('[data-testid="tools-panel"]');

  // Focusing the board closes the teaching panel (existing rule); from a
  // closed panel, a Space tap opens it and focus lands on its first option.
  await page.locator(".board").focus();
  await expect(panel).toHaveCSS("opacity", "0");
  await page.keyboard.press("Space");
  await expect(panel).toHaveCSS("opacity", "1");
  await expect(page.locator(".tools-panel .tp-add")).toBeFocused();

  // Escape closes it again and focus returns to the board (the opener).
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCSS("opacity", "0");
  await expect(page.locator(".board")).toBeFocused();

  // Holding Space past the hold threshold toggles the theme popover instead of the panel.
  await page.keyboard.down("Space");
  await page.waitForTimeout(800);
  await page.keyboard.up("Space");
  await expect(page.locator(".theme-popover")).toBeVisible();
  await page.keyboard.press("Escape");

  const theme0 = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.keyboard.press("Alt+t");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(theme0);
  const mode0 = await page.evaluate(() => document.documentElement.dataset.modeSetting);
  await page.keyboard.press("Alt+l");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.modeSetting)).not.toBe(mode0);
  expect(errors).toEqual([]);
});

test("the P key toggles only the tools panel (no corner panel button)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);
  const panel = page.locator('[data-testid="tools-panel"]');
  await expect(page.locator(".panel-toggle-btn")).toHaveCount(0);

  // Moving keyboard focus to the board closes the teaching panel (existing
  // rule); from there P toggles it open and closed — and nothing else.
  await page.locator(".board").focus();
  await expect(panel).toHaveCSS("opacity", "0");
  await page.keyboard.press("p");
  await expect(panel).toHaveCSS("opacity", "1");
  await page.keyboard.press("p");
  await expect(panel).toHaveCSS("opacity", "0");
  expect(errors).toEqual([]);
});

test("Space grabs the selected art, arrows move it, and the drop commits for good", async ({ page }) => {
  const errors = watchErrors(page);
  const sparse = sparseBoard();
  await openBoard(page, sparse);
  const xy = (s) => {
    const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(s?.transform ?? "");
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]), w: parseFloat(s.width) } : null;
  };

  await page.locator(".board").focus();
  await page.keyboard.press("Tab");     // first art in reading order
  const desc = await page.locator(".board").getAttribute("aria-activedescendant");
  const artId = desc.slice("art-".length);
  const before = xy(await tileStyle(page, artId));
  expect(before).not.toBeNull();

  await page.keyboard.press("Space");   // grab
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const during = xy(await tileStyle(page, artId));
  // The preview write can race this read in some engines; the drop below proves the steps landed.
  expect(during.x, "the grabbed art follows the arrow steps").toBeGreaterThanOrEqual(before.x);
  await page.keyboard.press("Space");   // drop: one commit
  // The committed position is past the start (the preview write may race the read above in some
  // engines, but the drop's exact recompute settles where the steps accumulated).
  await expect.poll(async () => xy(await tileStyle(page, artId))?.x).toBeGreaterThan(before.x + 2);
  const committed = xy(await tileStyle(page, artId));

  // The commit is the saved layout: a reload keeps the moved position.
  await page.reload();
  await expect(page.locator(".art-tile")).toHaveCount(sparse.arts.length);
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll(".art-tile")].filter((t) => !t.hidden && t.classList.contains("loading")).length,
  ), { timeout: 30_000 }).toBe(0);
  const after = xy(await tileStyle(page, artId));
  expect(Math.abs(after.x - committed.x)).toBeLessThanOrEqual(1.5);
  expect(errors).toEqual([]);
});

test("Shift+arrows resize a grabbed art, and Esc cancels the whole grab", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page, sparseBoard());
  const widthOf = async (id) => parseFloat((await tileStyle(page, id)).width);

  await page.locator(".board").focus();
  await page.keyboard.press("Tab");
  const artId = (await page.locator(".board").getAttribute("aria-activedescendant")).slice("art-".length);
  const before = await widthOf(artId);

  await page.keyboard.press("Space");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Space");   // drop: exact commit applies the accumulated growth
  await expect.poll(async () => widthOf(artId)).toBeGreaterThan(before + 5);
  const grown = await widthOf(artId);

  // A second grab, cancelled with Esc, leaves the committed size exactly as it was.
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Escape");
  await expect.poll(async () => widthOf(artId)).toBeCloseTo(grown, 0);
  expect(errors).toEqual([]);
});

test("Compare mounts an overlay per art and takes them away again", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("c");
  await expect(page.locator('[data-testid="compare-btn"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".change-layer")).toHaveCount(COUNT);
  await expect(page.locator(".toast")).toContainText("Shows pixels that changed since you turned Compare on");

  await page.keyboard.press("c");
  await expect(page.locator('[data-testid="compare-btn"]')).toHaveAttribute("aria-pressed", "false");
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

  // On a phone the free strip is the same panel strip as on desktop: it reads "Fit" while the
  // layout is lost, and its name says so.
  await openToolsPanel(page);
  const chip = page.locator("[data-testid=\"setting-btn\"]");
  await expect(chip).toContainText("Fit");
  await expect(chip).toHaveAttribute("aria-label", /Fit to this screen: the layout fills \d+% now/);
  await chip.click();

  await expect(chip).toContainText("Tidy");
  await expect(chip).toHaveAttribute("aria-label", /^Tidy up: pack every art tightly$/);
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
  expect(errors).toEqual([]);
});

test("the fit explanation does not repeat for the same screen shape", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);
  await expect(page.locator(".toast")).toContainText(/fills \d+% of this screen/);

  // Count later "fills" announcements on the rail's live region (the visible toast is the same
  // text while it shows; the counter only needs transitions into a fills message).
  await page.evaluate(() => {
    const region = document.querySelector('[role="status"]');
    window.__fills = 1;
    let last = region.textContent;
    new MutationObserver(() => {
      const text = region.textContent;
      if (text.includes("fills") && !last.includes("fills")) window.__fills += 1;
      last = text;
    }).observe(region, { childList: true, characterData: true, subtree: true });
  });

  // Turn the phone sideways and back: neither direction may re-explain what was already said.
  // Intentional: give the (debounced) ratio + 700ms toast timer their window in each shape.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(1500);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__fills)).toBe(1);

  // The persistent affordance is unaffected: the chip still offers the fit.
  await openToolsPanel(page);
  await expect(page.locator('[data-testid="setting-btn"]')).toContainText("Fit");
  expect(errors).toEqual([]);
});
