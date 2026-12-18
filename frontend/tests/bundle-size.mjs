// Bundle-size gate (T-03): the production assets must stay inside their budgets, so an
// accidental heavy import fails CI instead of silently bloating first load. Plain fs + zlib —
// no new dependencies. Run after `npm run build` (also wired into the CI check job).
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const assetsDir = new URL("../dist/assets/", import.meta.url);
const BUDGETS = [
  { pattern: /^index-.*\.js$/, gzLimit: 140 * 1024, label: "main JS" },
  { pattern: /^index-.*\.css$/, gzLimit: 25 * 1024, label: "main CSS" },
  // Lazy stats chunks (ArtStatsPanel + its snap/compute services, loaded on
  // first Stats press only): budgeted as a summed total so shared lazy chunks
  // cannot silently bloat the lazy payload either.
  { pattern: /^(ArtStatsPanel|templateSnap|captureSnap|snappedStore|artStats|useArtStats)-.*\.js$/, gzLimit: 64 * 1024, label: "stats lazy chunks (summed)", optional: true, sum: true },
];
const EDGE = 8 * 1024;   // warn within this distance of a limit, fail past it

let failed = false;
for (const { pattern, gzLimit, label, optional } of BUDGETS) {
  const files = readdirSync(assetsDir).filter((f) => pattern.test(f));
  if (!files.length && optional) { console.log(`skip: ${label} (no matching asset in this build)`); continue; }
  if (!files.length) { console.error(`FAIL: no ${label} asset found in dist/assets`); failed = true; continue; }
  const gz = files.reduce((n, f) => n + gzipSync(readFileSync(new URL(f, assetsDir))).length, 0);
  const status = gz > gzLimit ? "FAIL" : gz > gzLimit - EDGE ? "WARN" : "ok";
  if (status === "FAIL") failed = true;
  console.log(`${status}: ${label} ${files.join(", ")} gzip ${(gz / 1024).toFixed(1)} KiB (limit ${(gzLimit / 1024).toFixed(0)} KiB)`);
}
if (failed) process.exitCode = 1;
