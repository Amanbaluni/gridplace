import { expect, test } from "@playwright/test";
import { openBoard, openToolsPanel, watchErrors } from "./helpers.js";

// Phase 6 — reduced motion is not just CSS: the zoom glide and the FLIP tile moves must not run.
test.use({ reducedMotion: "reduce" });

test("the zoom arrives at once and no tile animation runs", async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    window.__animateCalls = 0;
    const real = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      window.__animateCalls += 1;
      return real.apply(this, args);
    };
  });
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("Tab");     // first art
  await page.keyboard.press("Enter");   // zoom to it
  await expect(page.locator(".zoom-reset")).toHaveText(/%$/);
  await expect(page.locator(".board")).toHaveAttribute("data-focus", "");

  await page.keyboard.press("Escape");  // back to the whole board
  await expect(page.locator(".zoom-reset")).toHaveText("");
  await expect.poll(() => page.evaluate(() => document.querySelector(".board").hasAttribute("data-focus"))).toBe(false);

  expect(await page.evaluate(() => window.__animateCalls), "no Web Animation runs").toBe(0);
  expect(errors).toEqual([]);
});

test("a loading art shows a still tint instead of the sweep", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const still = await page.evaluate(() => {
    const tile = document.createElement("div");
    tile.className = "art-tile loading";
    document.body.appendChild(tile);
    const after = getComputedStyle(tile, "::after");
    const result = { animation: after.animationName, background: after.backgroundImage };
    tile.remove();
    return result;
  });
  expect(still.animation, "the repeating gradient sweep does not run").toBe("none");
  expect(still.background, "a flat tint says loading instead").toBe("none");
  expect(errors).toEqual([]);
});

test("the handle hold-fill still sweeps, and closing panels hide without the visibility delay", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  const handle = page.locator('[data-testid="handle"]');
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(120);   // inside the 550ms hold, fill sweeping
  const fillDuration = await page.evaluate(() => {
    const fill = document.querySelector(".handle.is-holding .handle-bar i");
    return fill ? getComputedStyle(fill).transitionDuration : null;
  });
  expect(fillDuration, "the progress sweep is exempt from the reduced-motion duration kill").toBe("0.55s");
  await page.mouse.up();

  await openToolsPanel(page);
  const delay = await page.locator('[data-testid="tools-panel"]').evaluate((el) => getComputedStyle(el).transitionDelay);
  expect(delay.split(",").every((d) => d.trim() === "0s"), `no lingering visibility delay (got ${delay})`).toBe(true);
  expect(errors).toEqual([]);
});

test("a layout change does not glide either", async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    window.__animateCalls = 0;
    const real = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      window.__animateCalls += 1;
      return real.apply(this, args);
    };
  });
  await openBoard(page);

  await page.locator(".board").focus();
  await page.keyboard.press("t");   // tidy repacks every art
  await expect(page.locator('[data-testid="undo-btn"]')).toBeEnabled();
  expect(await page.evaluate(() => window.__animateCalls)).toBe(0);
  expect(errors).toEqual([]);
});
