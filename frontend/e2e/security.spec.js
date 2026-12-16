import { expect, test } from "@playwright/test";
import { openBoard, openEmptyBoard, watchErrors } from "./helpers.js";

// Phase 7 — no third-party font, no CSP violations, and the app opens again with no network.
// `vite preview` does not send vercel.json's headers, so the header values themselves are checked
// by tests/security.mjs; here the page-side behaviour is checked.

test("the app makes no third-party font request and reports no CSP violation", async ({ page }) => {
  const errors = watchErrors(page);
  const thirdParty = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.host)) thirdParty.push(url.href);
  });
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });

  await openEmptyBoard(page);
  await expect(page.locator(".wordmark")).toBeVisible();
  // Pixelify Sans is the pixel theme's display face now (the default atelier theme sets its
  // wordmark in Georgia), so load that theme to make the browser fetch the self-hosted font.
  await page.evaluate(() => localStorage.setItem("gridplace-theme", JSON.stringify({ v: 1, theme: "pixel", mode: "light" })));
  await page.reload();
  await expect(page.locator(".wordmark")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('600 30px "Pixelify Sans"'))).toBe(true);

  // Drive the surfaces that used to need inline styles.
  await page.locator(".empty-add").click();
  await expect(page.getByRole("dialog", { name: "Add art" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator('[data-testid="handle"]').click();
  await page.getByRole("button", { name: "Export or import board" }).click();
  await expect(page.getByRole("dialog", { name: "Export or import" })).toBeVisible();
  await page.keyboard.press("Escape");

  expect(thirdParty, "no Google Fonts request").toEqual([]);
  expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
  expect(errors).toEqual([]);
});

test("an offline reload still opens the board from the service worker cache", async ({ page, context, browserName }) => {
  // Firefox's offline emulation refuses the main-frame navigation before the service worker can
  // answer it (NS_ERROR_OFFLINE), so the cache path cannot be exercised there. Chromium drives it.
  test.skip(browserName !== "chromium", "offline navigation is only emulated faithfully in Chromium");
  const errors = watchErrors(page);
  await openBoard(page);
  await page.evaluate(() => navigator.serviceWorker.ready);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("listbox", { name: "Board" })).toBeVisible();
  await expect(page.locator(".art-tile")).toHaveCount(32);
  await expect(page.locator(".handle-zone")).toHaveCount(1);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  expect(errors.filter((message) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(message))).toEqual([]);
});
