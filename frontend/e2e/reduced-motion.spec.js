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
  await expect(page.locator(".zoom-reset")).toHaveText(/%$/);
  await expect(page.locator(".board")).toHaveAttribute("data-focus", "");

  await page.keyboard.press("Escape");  // back to the whole board
  await expect(page.locator(".zoom-reset")).toHaveText("");
  await expect.poll(() => page.evaluate(() => document.querySelector(".board").hasAttribute("data-focus"))).toBe(false);

  expect(await page.evaluate(() => window.__animateCalls), "no Web Animation runs").toBe(0);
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
  await expect(page.getByRole("button", { name: /^Undo/ })).toBeEnabled();
  expect(await page.evaluate(() => window.__animateCalls)).toBe(0);
  expect(errors).toEqual([]);
});
