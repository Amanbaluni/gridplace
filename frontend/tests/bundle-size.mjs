// Bundle-size gate (T-03): the production assets must stay inside their budgets, so an
// accidental heavy import fails CI instead of silently bloating first load. Plain fs + zlib —
// no new dependencies. Run after `npm run build` (also wired into the CI check job).
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const assetsDir = new URL("../dist/assets/", import.meta.url);
const BUDGETS = [
  { pattern: /^index-.*\.js$/, gzLimit: 140 * 1024, label: "main JS" },
  { pattern: /^index-.*\.css$/, gzLimit: 25 * 1024, label: "main CSS" },
];
const EDGE = 8 * 1024;   // warn within this distance of a limit, fail past it

let failed = false;
for (const { pattern, gzLimit, label } of BUDGETS) {
  const file = readdirSync(assetsDir).find((f) => pattern.test(f));
  if (!file) { console.error(`FAIL: no ${label} asset found in dist/assets`); failed = true; continue; }
  const gz = gzipSync(readFileSync(new URL(file, assetsDir))).length;
  const status = gz > gzLimit ? "FAIL" : gz > gzLimit - EDGE ? "WARN" : "ok";
  if (status === "FAIL") failed = true;
  console.log(`${status}: ${label} ${file} gzip ${(gz / 1024).toFixed(1)} KiB (limit ${(gzLimit / 1024).toFixed(0)} KiB)`);
}
if (failed) process.exitCode = 1;
