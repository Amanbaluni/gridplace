// Bundle-size gate (T-03): the production assets must stay inside their budgets, so an
// accidental heavy import fails CI instead of silently bloating first load. Plain fs + zlib —
// no new dependencies. Run after `npm run build` (also wired into the CI check job).
//
// Classification is by EXCLUSION: the entry chunk(s) get the main budget, the entry CSS gets
// its own, and EVERY other JS asset counts toward the lazy budget. (The previous gate
// pattern-matched chunk names like ArtStatsPanel/useArtStats; after a rename those chunks
// silently stopped being measured at all, including not failing when absent.)
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const assetsDir = new URL("../dist/assets/", import.meta.url);
const ENTRY_JS = /^index-.*\.js$/;
const ENTRY_CSS = /^index-.*\.css$/;
const BUDGETS = [
  { label: "main JS", test: (f) => ENTRY_JS.test(f), gzLimit: 160 * 1024, required: true },
  { label: "main CSS", test: (f) => ENTRY_CSS.test(f), gzLimit: 25 * 1024, required: true },
  // All remaining JS (dynamic-import lazy chunks, vendor splits, anything new):
  // summed against one lazy budget so no chunk can escape measurement by renaming.
  { label: "lazy JS (summed, all non-entry chunks)", test: (f) => f.endsWith(".js") && !ENTRY_JS.test(f), gzLimit: 64 * 1024, required: false },
];
const EDGE = 8 * 1024;   // warn within this distance of a limit, fail past it

const files = readdirSync(assetsDir).filter((f) => /\.(js|css)$/.test(f));
let failed = false;
for (const { label, test, gzLimit, required } of BUDGETS) {
  const matched = files.filter(test).sort();
  if (!matched.length && required) { console.error(`FAIL: no ${label} asset found in dist/assets`); failed = true; continue; }
  const gz = matched.reduce((n, f) => n + gzipSync(readFileSync(new URL(f, assetsDir))).length, 0);
  const status = gz > gzLimit ? "FAIL" : gz > gzLimit - EDGE ? "WARN" : "ok";
  if (status === "FAIL") failed = true;
  console.log(`${status}: ${label} ${matched.join(", ") || "(none)"} gzip ${(gz / 1024).toFixed(1)} KiB (limit ${(gzLimit / 1024).toFixed(0)} KiB)`);
}
if (failed) process.exitCode = 1;
