import { defineConfig } from "@playwright/test";

// Browser tests run against the production build (the service worker and the real bundle), not the
// dev server. `PW_CHANNEL=msedge` runs them in the installed Edge, `PW_BROWSER=firefox|webkit`
// switches engine; CI installs Chromium and leaves both unset.
const channel = process.env.PW_CHANNEL;
const browserName = process.env.PW_BROWSER || "chromium";

// The performance harness (e2e/perf.spec.js) is slow and wants a quiet machine, so it stays out of
// the default `npm run test:e2e`. It runs when the CLI names that file (`npm run test:perf`) or when
// PERF=1 is set; naming it explicitly has to work without asking the caller to set an env var on
// Windows, where `PERF=1 command` is not shell syntax.
const perfRun = process.env.PERF === "1" || process.argv.some((arg) => arg.includes("perf.spec"));

export default defineConfig({
  testDir: "./e2e",
  testIgnore: perfRun ? undefined : ["**/perf.spec.js"],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  // Each test paints the whole 32-art board from 1000 x 1000 tiles, so only a few pages can decode
  // at once on one machine; more workers make the shared stub server and image decoding the
  // bottleneck and produce timeouts that say nothing about the app.
  workers: 4,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
    ...(channel ? { channel } : {}),
  },
  projects: [{ name: browserName, use: { browserName } }],
  webServer: {
    command: "npm run build && npm run preview -- --port 4173 --strictPort --host 127.0.0.1",
    url: "http://127.0.0.1:4173",
    // Stats tests intercept this origin (see e2e/stats.spec.js); a reused
    // server built without it will not show the Stats button — rebuild first.
    env: { VITE_STATS_ORIGIN: "https://stats.fixture" },
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
