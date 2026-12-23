import { expect, test } from "@playwright/test";
import { openBoard, watchErrors } from "./helpers.js";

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
  // The badge exists (restored) but arrives without any animation (asserted below via __animateCalls).
  await expect(page.locator(".zoom-reset")).toHaveCount(1);
  await expect(page.locator(".board")).toHaveAttribute("data-focus", "");

  await page.keyboard.press("Escape");  // back to the whole board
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

test("shell transitions collapse under reduced motion (sheet hides at once)", async ({ page }) => {
  const errors = watchErrors(page);
  await openBoard(page);

  await page.getByRole("button", { name: /My arts/ }).click();
  const panel = page.locator('[data-testid="my-arts-panel"]');
  await expect(panel).toBeVisible();
  const duration = await panel.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration));
  expect(duration, "sheet transitions are flattened to the 1ms reduced-motion budget").toBeLessThanOrEqual(0.0015);

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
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
