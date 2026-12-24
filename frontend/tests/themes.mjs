import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { THEMES, MODES, PALETTES, DEFAULT_PREF, parsePref, serializePref, resolveMode, nextModeSetting, nextPalette, getSnapshot, subscribe, setPref } from "../src/theme/themeStore.js";

// Phase P2 — the theme core: pref parsing/corrupt fallback, Auto resolution, and parity between
// the JS store and themes.css (identical token sets in all THEMES.length*2 blocks, popover row
// hexes matching their own theme's token blocks).

let passed = 0, failed = 0;
const ok = (value, name) => {
  if (value) passed++;
  else { failed++; console.error(`  FAIL: ${name}`); }
};
const eq = (actual, expected, name) => ok(JSON.stringify(actual) === JSON.stringify(expected), `${name} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);

console.log("== themes ==");

// ---- parsePref: valid, corrupt, missing, partial (per-field fallback)
eq(parsePref(null), DEFAULT_PREF, "missing (null) -> defaults");
eq(parsePref(undefined), DEFAULT_PREF, "missing (undefined) -> defaults");
eq(parsePref(""), DEFAULT_PREF, "empty string -> defaults");
eq(parsePref("not json {"), DEFAULT_PREF, "corrupt JSON -> defaults");
eq(parsePref("42"), DEFAULT_PREF, "non-object JSON -> defaults");
eq(parsePref("[1,2]"), DEFAULT_PREF, "array JSON -> defaults");
eq(parsePref('{"v":1,"theme":"retro","mode":"dark"}'), { theme: "paper", mode: "dark", palette: "paper" }, "valid stored pref parses (legacy retro migrates to paper)");
eq(parsePref('{"theme":"retro"}'), { theme: "paper", mode: "auto", palette: "paper" }, "partial: theme only keeps default mode");
eq(parsePref('{"mode":"light"}'), { theme: "paper", mode: "light", palette: "paper" }, "partial: mode only keeps default theme");
eq(parsePref('{"theme":"neon","mode":"dark"}'), { theme: "paper", mode: "dark", palette: "paper" }, "unknown theme falls back, valid mode kept");
eq(parsePref('{"theme":"pixel","mode":"sepia"}'), { theme: "paper", mode: "auto", palette: "paper" }, "legacy theme normalises to paper, unknown mode falls back");
eq(parsePref('{"theme":"neon","mode":"sepia"}'), DEFAULT_PREF, "both unknown -> defaults");
eq(parsePref({ theme: "swiss", mode: "light" }), { theme: "paper", mode: "light", palette: "paper" }, "object input: legacy theme ids normalise to paper, mode kept");
eq(parsePref('{"v":2,"theme":"paper","mode":"dark","accent":"ember"}'), { theme: "paper", mode: "dark", palette: "handled" }, "v2 accent migrates to the closest palette");
eq(parsePref('{"v":2,"theme":"paper","mode":"dark","accent":"neon"}'), { theme: "paper", mode: "dark", palette: "paper" }, "unknown accent falls back to paper palette, valid fields kept");
eq(parsePref('{"v":3,"theme":"attio","mode":"light"}'), { theme: "paper", mode: "light", palette: "attio" }, "v3 theme-as-palette migrates to the palette dimension");
eq(parsePref('{"v":4,"theme":"paper","mode":"dark","palette":"handled"}'), { theme: "paper", mode: "dark", palette: "handled" }, "v4 pref parses");
for (const { theme, id: palette } of PALETTES) for (const mode of MODES) {
  eq(parsePref(serializePref({ theme, mode, palette })), { theme, mode, palette }, `roundtrip ${theme}/${palette}/${mode}`);
}
eq(JSON.parse(serializePref({ theme: "paper", mode: "dark", palette: "attio" })).v, 4, "serialized pref carries v:4");

// ---- resolveMode: every setting x system scheme
eq(resolveMode("auto", false), "light", "auto + light OS -> light");
eq(resolveMode("auto", true), "dark", "auto + dark OS -> dark");
eq(resolveMode("light", false), "light", "light + light OS -> light");
eq(resolveMode("light", true), "light", "light + dark OS -> light (forced)");
eq(resolveMode("dark", false), "dark", "dark + light OS -> dark (forced)");
eq(resolveMode("dark", true), "dark", "dark + dark OS -> dark");
eq(resolveMode("bogus", true), "dark", "unknown setting follows the device");
eq(nextPalette("paper", "paper"), "attio", "palette registry: nextPalette cycles within the theme");
eq(nextPalette("royal-copenhagen", "paper"), "paper", "palette cycle wraps within the theme");
eq(nextPalette("bogus", "paper"), "paper", "unknown palette cycles to the theme's first palette");
eq(nextPalette("crt-cyberpunk", "retri-crt"), "crt-matrix", "retri-crt palettes cycle within retri-crt");
eq(nextPalette("crt-solar", "retri-crt"), "crt-cyberpunk", "retri-crt palette cycle wraps within retri-crt");
eq(parsePref({ theme: "mk1300", mode: "dark", palette: "mk-matrix" }), { theme: "retri-crt", mode: "dark", palette: "crt-matrix" }, "legacy mk1300 ids migrate to retri-crt ids");
eq(nextModeSetting("auto"), "light", "Alt+L cycles auto -> light");
eq(nextModeSetting("light"), "dark", "Alt+L cycles light -> dark");
eq(nextModeSetting("dark"), "auto", "Alt+L cycles dark -> auto");

// ---- store: stable snapshot identity, notify only on change, unsubscribe works (no storage in Node)
const first = getSnapshot();
ok(getSnapshot() === first, "getSnapshot identity is stable between reads");
let notified = 0;
const unsubscribe = subscribe(() => { notified++; });
const changed = setPref({ theme: "paper", mode: "dark" });
ok(changed !== first && getSnapshot() === changed, "setPref replaces the snapshot");
ok(notified === 1, "listener notified once on change");
setPref({ theme: "paper", mode: "dark" });
ok(notified === 1 && getSnapshot() === changed, "setPref with the same value keeps identity and stays silent");
unsubscribe();
setPref({ theme: "paper", mode: "auto" });
ok(notified === 1, "unsubscribed listener is not called");
eq(getSnapshot(), DEFAULT_PREF, "store settles back on the defaults");

// ---- themes.css parity
const root = fileURLToPath(new URL("..", import.meta.url));
const css = readFileSync(join(root, "src/styles/themes.css"), "utf8");

const blocks = new Map(); // "theme/mode" -> { name: value }
for (const match of css.matchAll(/html\[data-theme="(\w[\w-]*)"\]\[data-mode="(\w+)"\] \{([\s\S]*?)\n\}/g)) {
  const vars = {};
  for (const decl of match[3].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
  blocks.set(`${match[1]}/${match[2]}`, vars);
}
// Palettes are a dimension INSIDE the Paper theme: palettes.css blocks select
// html[data-theme="paper"][data-mode][data-palette="<id>"] with the identical var set;
// merge them in (keyed paper/<palette>/<mode>) before every parity/offline/contrast check.
{
  const palettesCss = readFileSync(join(root, "src/styles/palettes.css"), "utf8");
  for (const match of palettesCss.matchAll(/html\[data-theme="([\w-]+)"\]\[data-mode="(\w+)"\]\[data-palette="([\w-]+)"\] \{([\s\S]*?)\n\}/g)) {
    const vars = {};
    for (const decl of match[4].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
    blocks.set(`${match[1]}/${match[3]}/${match[2]}`, vars);
  }
  const crtCss = readFileSync(join(root, "src/styles/retri-crt.css"), "utf8");
  for (const match of crtCss.matchAll(/html\[data-theme="retri-crt"\]\[data-mode="(\w+)"\]\[data-palette="([\w-]+)"\] \{([\s\S]*?)\n\}/g)) {
    const vars = {};
    for (const decl of match[3].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
    blocks.set(`retri-crt/${match[2]}/${match[1]}`, vars);
  }
  const wpCss = readFileSync(join(root, "src/styles/wplace.css"), "utf8");
  for (const match of wpCss.matchAll(/html\[data-theme="wplace"\]\[data-mode="(\w+)"\]\[data-palette="([\w-]+)"\] \{([\s\S]*?)\n\}/g)) {
    const vars = {};
    for (const decl of match[3].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
    blocks.set(`wplace/${match[2]}/${match[1]}`, vars);
  }
}
eq([...blocks.keys()].sort(), [
  "paper/dark", "paper/light",
  ...PALETTES.filter((p) => p.id !== "paper").flatMap((p) => [`${p.theme}/${p.id}/dark`, `${p.theme}/${p.id}/light`]),
].sort(), `themes.css + palettes.css + retri-crt.css + wplace.css define all theme/mode/palette blocks (${THEMES.length} themes, ${PALETTES.length} palettes, 2 modes)`);
const varNames = (key) => Object.keys(blocks.get(key) ?? {}).sort().join(",");
for (const key of blocks.keys()) ok(varNames(key) === varNames("paper/light"), `${key} defines the identical var set as paper/light`);

// ---- CRT scanlines were removed with the retro skin: no --crt-* tokens anywhere
// (the e2e paper spec asserts the DOM absence of any scanline layer).
for (const mode of ["light", "dark"]) {
  const paper = blocks.get(`paper/${mode}`);
  ok(!("--crt-op" in (paper ?? {})) && !("--crt-line" in (paper ?? {})), `paper/${mode} defines no --crt-* tokens`);
}

// --changed is the Compare *control* accent (pressed button, picker dot); it never feeds the
// canvas marks, which are theme-neutral inverted pixels. Paper defines it in both modes.
for (const m of ["light", "dark"]) ok(Boolean(blocks.get(`paper/${m}`)?.["--changed"]), `paper/${m} defines --changed`);

// ---- offline page parity (P7): the static offline page cannot load the app bundle, so
// offline.css carries a deliberate hex-exact token subset; every var it defines must match
// the themes.css block for the same theme/mode, and theme-init.js must be in the SW shell.
const offlineCss = readFileSync(join(root, "public/offline.css"), "utf8");
const offlineBlocks = new Map();
for (const match of offlineCss.matchAll(/html\[data-theme="(\w[\w-]*)"\]\[data-mode="(\w+)"\] \{([\s\S]*?)\n\}/g)) {
  const vars = {};
  for (const decl of match[3].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
  offlineBlocks.set(`${match[1]}/${match[2]}`, vars);
}
for (const match of offlineCss.matchAll(/html\[data-theme="([\w-]+)"\]\[data-mode="(\w+)"\]\[data-palette="([\w-]+)"\] \{([\s\S]*?)\n\}/g)) {
  const vars = {};
  for (const decl of match[4].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
  offlineBlocks.set(`${match[1]}/${match[3]}/${match[2]}`, vars);
}
eq([...offlineBlocks.keys()].sort(), [...blocks.keys()].sort(), `offline.css defines all theme/mode/palette blocks (${THEMES.length} theme x ${PALETTES.length} palettes x 2 modes)`);
// Explicit paper offline parity (the loop below checks every offline var against themes.css):
for (const mode of ["light", "dark"]) {
  const offlinePaper = offlineBlocks.get(`paper/${mode}`);
  ok(Boolean(offlinePaper), `offline paper/${mode} block exists`);
  ok(!("--crt-op" in (offlinePaper ?? {})) && !("--crt-line" in (offlinePaper ?? {})), `offline paper/${mode} defines no --crt-* tokens`);
}
for (const [key, vars] of offlineBlocks) {
  ok(Object.keys(vars).length > 0, `offline ${key} defines a token subset`);
  for (const [name, value] of Object.entries(vars)) {
    ok(blocks.get(key)?.[name] === value, `offline ${key} ${name} matches themes.css (offline "${value}", themes "${blocks.get(key)?.[name]}")`);
  }
}
ok(existsSync(join(root, "public/theme-init.js")), "public/theme-init.js exists");
ok(!existsSync(join(root, "public/offline-theme.js")), "public/offline-theme.js is gone (renamed to theme-init.js)");
const themeInitJs = readFileSync(join(root, "public/theme-init.js"), "utf8");
ok(themeInitJs.includes("gridplace-theme"), "theme-init.js reads gridplace-theme");
ok(themeInitJs.includes('"paper"'), "theme-init.js THEMES includes paper");
ok(themeInitJs.includes("prefers-color-scheme: dark"), "theme-init.js resolves Auto via matchMedia");
ok(themeInitJs.includes("src/theme/themeStore.js"), "theme-init.js header names themeStore.js as its sync source");
const swJs = readFileSync(join(root, "public/sw.js"), "utf8");
ok(swJs.includes('"/theme-init.js"'), "sw.js SHELL includes /theme-init.js");
ok(swJs.includes('"/apple-touch-icon.png"'), "sw.js SHELL includes /apple-touch-icon.png");
ok(swJs.includes("gridplace-v16"), "sw.js cache bumped to gridplace-v16 (Wplace theme)");
ok(!swJs.includes("gridplace-v15"), "sw.js no longer uses gridplace-v15");
ok(swJs.includes("/fonts/pixelify-sans-var.woff2"), "sw.js SHELL includes the self-hosted Pixelify Sans (Wplace theme)");
ok(!swJs.includes("gridplace-v9"), "sw.js no longer uses gridplace-v9");
ok(swJs.includes('"/fonts/inter-var.woff2"'), "sw.js SHELL includes the self-hosted Inter font");
ok(swJs.includes('"/fonts/jetbrains-mono-400.woff2"'), "sw.js SHELL includes the self-hosted JetBrains Mono font");
ok(swJs.includes("/fonts/press-start-2p-400.woff2"), "sw.js SHELL includes the self-hosted Press Start 2P (Retri CRT theme)");
ok(swJs.includes("/fonts/vt323-400.woff2"), "sw.js SHELL includes the self-hosted VT323 (Retri CRT theme)");
const offlineHtml = readFileSync(join(root, "public/offline.html"), "utf8");
ok(offlineHtml.includes('<script src="/theme-init.js" defer></script>'), "offline.html loads theme-init.js deferred");
ok(offlineHtml.includes("viewport-fit=cover"), "offline.html covers the notch (viewport-fit=cover)");
ok(offlineHtml.includes('data-theme="paper" data-mode="light"'), "offline.html carries paper/light static defaults");
const indexHtml = readFileSync(join(root, "index.html"), "utf8");
ok(indexHtml.includes('<script src="/theme-init.js"></script>'), "index.html loads theme-init.js (blocking, in head, before first paint)");
ok(offlineCss.includes('font-family: "Inter"') && offlineCss.includes('font-family: "JetBrains Mono"'), "offline.css carries the display @font-face rules");

// ---- contrast gate (U-03): focus rings and soft-background text must stay readable in every
// skin. Soft colours are composited over --surface (the panels/modals they sit on). Thresholds:
// focus (non-text) >= 3:1, text pairs >= 4.5:1, all computed from the token blocks above.
{
  const parseColor = (s) => {
    if (typeof s !== "string") return null;
    s = s.trim();
    if (s.startsWith("#")) {
      const h = s.slice(1), v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
      return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16), 1];
    }
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map((x) => parseFloat(x));
    return [p[0], p[1], p[2], p[3] ?? 1];
  };
  const over = (c, bg) => [0, 1, 2].map((i) => Math.round(c[i] * c[3] + bg[i] * (1 - c[3])));
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    if (!a || !b) return 0;
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  for (const [key, vars] of blocks) {
    const surface = parseColor(vars["--surface"]);
    const bg = parseColor(vars["--bg"]);
    const focus = parseColor(vars["--focus"]);
    ok(ratio(focus, bg) >= 3, `${key} --focus on --bg >= 3:1 (got ${ratio(focus, bg).toFixed(2)})`);
    ok(ratio(focus, surface) >= 3, `${key} --focus on --surface >= 3:1 (got ${ratio(focus, surface).toFixed(2)})`);
    for (const pair of ["changed", "danger", "warn", "ok"]) {
      const soft = over(parseColor(vars[`--${pair}-soft`]), surface);
      const onSoft = parseColor(vars[`--${pair}-on-soft`]);
      ok(ratio(onSoft, soft) >= 4.5, `${key} --${pair}-on-soft on --${pair}-soft >= 4.5:1 (got ${ratio(onSoft, soft).toFixed(2)})`);
    }
    // --faint carries the prototype's exact (low-contrast) values and is decorative-only
    // (meta/legend separators); every text use goes through --muted or darker, gated above
    // via ink/soft pairs. Owner-directed prototype parity — do not re-add a text pair here
    // without also moving those separators back to --muted.
    const accentSoft = over(parseColor(vars["--accent-soft"]), surface);
    ok(ratio(parseColor(vars["--accent-on-soft-hi"]), accentSoft) >= 4.5, `${key} --accent-on-soft-hi on --accent-soft >= 4.5:1 (got ${ratio(parseColor(vars["--accent-on-soft-hi"]), accentSoft).toFixed(2)})`);
    ok(ratio(parseColor(vars["--accent-on-soft-hi"]), parseColor(vars["--surface-2"])) >= 4.5, `${key} --accent-on-soft-hi on --surface-2 >= 4.5:1 (got ${ratio(parseColor(vars["--accent-on-soft-hi"]), parseColor(vars["--surface-2"])).toFixed(2)})`);
    ok(ratio(parseColor(vars["--ink"]), bg) >= 4.5, `${key} --ink on --bg >= 4.5:1`);
  }
}

console.log(`\n${passed} themes checks passed${failed ? `, ${failed} failed` : ""}`);
if (failed) process.exitCode = 1;
