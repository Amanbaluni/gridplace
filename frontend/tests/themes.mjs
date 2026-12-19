import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { THEMES, MODES, DEFAULT_PREF, parsePref, serializePref, resolveMode, nextModeSetting, nextTheme, getSnapshot, subscribe, setPref } from "../src/theme/themeStore.js";
import { GLYPH_SETS, GLYPH_NAMES } from "../src/components/icons/glyphs.js";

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
eq(parsePref('{"v":1,"theme":"pixel","mode":"dark"}'), { theme: "pixel", mode: "dark" }, "valid stored pref parses");
eq(parsePref('{"theme":"swiss"}'), { theme: "swiss", mode: "auto" }, "partial: theme only keeps default mode");
eq(parsePref('{"mode":"light"}'), { theme: "atelier", mode: "light" }, "partial: mode only keeps default theme");
eq(parsePref('{"theme":"neon","mode":"dark"}'), { theme: "atelier", mode: "dark" }, "unknown theme falls back, valid mode kept");
eq(parsePref('{"theme":"drafting","mode":"sepia"}'), { theme: "drafting", mode: "auto" }, "unknown mode falls back, valid theme kept");
eq(parsePref('{"theme":"neon","mode":"sepia"}'), DEFAULT_PREF, "both unknown -> defaults");
eq(parsePref({ theme: "pixel", mode: "light" }), { theme: "pixel", mode: "light" }, "object input validates the same way");
for (const theme of THEMES) for (const mode of MODES) {
  eq(parsePref(serializePref({ theme, mode })), { theme, mode }, `roundtrip ${theme}/${mode}`);
}
eq(JSON.parse(serializePref({ theme: "pixel", mode: "dark" })).v, 1, "serialized pref carries v:1");

// ---- resolveMode: every setting x system scheme
eq(resolveMode("auto", false), "light", "auto + light OS -> light");
eq(resolveMode("auto", true), "dark", "auto + dark OS -> dark");
eq(resolveMode("light", false), "light", "light + light OS -> light");
eq(resolveMode("light", true), "light", "light + dark OS -> light (forced)");
eq(resolveMode("dark", false), "dark", "dark + light OS -> dark (forced)");
eq(resolveMode("dark", true), "dark", "dark + dark OS -> dark");
eq(resolveMode("bogus", true), "dark", "unknown setting follows the device");
eq(nextTheme("atelier"), "drafting", "Alt+T cycles to the next theme");
eq(nextTheme("retro"), "atelier", "theme cycle wraps around");
eq(nextTheme("bogus"), "atelier", "unknown theme cycles to the first");
eq(nextModeSetting("auto"), "light", "Alt+L cycles auto -> light");
eq(nextModeSetting("light"), "dark", "Alt+L cycles light -> dark");
eq(nextModeSetting("dark"), "auto", "Alt+L cycles dark -> auto");

// ---- store: stable snapshot identity, notify only on change, unsubscribe works (no storage in Node)
const first = getSnapshot();
ok(getSnapshot() === first, "getSnapshot identity is stable between reads");
let notified = 0;
const unsubscribe = subscribe(() => { notified++; });
const changed = setPref({ theme: "swiss" });
ok(changed !== first && getSnapshot() === changed, "setPref replaces the snapshot");
ok(notified === 1, "listener notified once on change");
setPref({ theme: "swiss" });
ok(notified === 1 && getSnapshot() === changed, "setPref with the same value keeps identity and stays silent");
unsubscribe();
setPref({ theme: "atelier", mode: "auto" });
ok(notified === 1, "unsubscribed listener is not called");
eq(getSnapshot(), DEFAULT_PREF, "store settles back on the defaults");

// ---- themes.css parity
const root = fileURLToPath(new URL("..", import.meta.url));
const css = readFileSync(join(root, "src/styles/themes.css"), "utf8");

const blocks = new Map(); // "theme/mode" -> { name: value }
for (const match of css.matchAll(/html\[data-theme="(\w+)"\]\[data-mode="(\w+)"\] \{([\s\S]*?)\n\}/g)) {
  const vars = {};
  for (const decl of match[3].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
  blocks.set(`${match[1]}/${match[2]}`, vars);
}
eq([...blocks.keys()].sort(), THEMES.flatMap((t) => [`${t}/dark`, `${t}/light`]).sort(), `themes.css defines all ${THEMES.length * 2} theme/mode blocks (${THEMES.length} themes)`);
const varNames = (key) => Object.keys(blocks.get(key) ?? {}).sort().join(",");
for (const key of blocks.keys()) ok(varNames(key) === varNames("atelier/light"), `${key} defines the identical var set as atelier/light`);

// ---- CRT scanlines: retro is the only theme that paints them. Every block defines --crt-line
// and --crt-op (the identical-set check above); retro sets opacity 1 in both modes, every other
// theme sets 0 with a transparent line, so the shared sheets are a paint no-op elsewhere.
for (const mode of ["light", "dark"]) {
  const retro = blocks.get(`retro/${mode}`);
  ok(retro?.["--crt-op"] === "1", `retro/${mode} sets --crt-op: 1 (got ${retro?.["--crt-op"]})`);
  ok(Boolean(retro?.["--crt-line"]) && retro["--crt-line"] !== "transparent", `retro/${mode} defines a painted --crt-line (got ${retro?.["--crt-line"]})`);
  ok(Object.keys(retro ?? {}).includes("--crt-line") && Object.keys(retro ?? {}).includes("--crt-op"), `retro/${mode} defines the full var set including --crt-*`);
}
for (const theme of THEMES.filter((t) => t !== "retro")) for (const mode of ["light", "dark"]) {
  const block = blocks.get(`${theme}/${mode}`);
  ok(block?.["--crt-op"] === "0", `${theme}/${mode} sets --crt-op: 0 (got ${block?.["--crt-op"]})`);
  ok(block?.["--crt-line"] === "transparent", `${theme}/${mode} sets --crt-line: transparent (got ${block?.["--crt-line"]})`);
}

// --changed is the Compare *control* accent (pressed button, picker dot): it still differs per
// theme, but it no longer feeds the canvas marks, which are theme-neutral inverted pixels.
ok(new Set(THEMES.flatMap((t) => ["light", "dark"].map((m) => blocks.get(`${t}/${m}`)?.["--changed"]))).size > 4, "--changed differs per theme");

// ---- popover row parity: each row's swatch dots and base surface come from its own token block
const rowRule = (id, cls) => {
  const selector = cls ? `[data-row-theme="${id}"] .${cls}` : `.theme-row[data-row-theme="${id}"]`;
  const match = css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
};
const hexOf = (rule, prop) => (rule.match(new RegExp(`${prop}:\\s*(#[0-9a-f]{3,8})`, "i")) || [])[1]?.toLowerCase();
for (const theme of THEMES) {
  const light = blocks.get(`${theme}/light`);
  const dark = blocks.get(`${theme}/dark`);
  const accent = hexOf(rowRule(theme, "sw-accent"), "background");
  ok(accent === light["--accent"]?.toLowerCase() || accent === dark["--accent"]?.toLowerCase(), `${theme} row accent dot matches its token block accent (got ${accent})`);
  ok(hexOf(rowRule(theme, "sw-bg"), "background") === light["--bg"]?.toLowerCase(), `${theme} row bg dot matches its light --bg`);
  ok(hexOf(rowRule(theme, "sw-changed"), "background") === light["--changed"]?.toLowerCase(), `${theme} row changed dot matches its light --changed`);
  const surface = hexOf(rowRule(theme), "background");
  ok(surface === light["--surface"]?.toLowerCase() || surface === dark["--surface"]?.toLowerCase(), `${theme} row surface matches its token block --surface (got ${surface})`);
}

// ---- glyph sets (P3): every set carries the full 23-name roster, render props, and
// well-formed non-empty nodes; the sets must actually differ from each other.
const GLYPH_CLS = ["g-accent", "g-changed", "g-ink", "g-paper", "g-warn", "g-danger", "g-ok", "g-outline", "g-line", "g-line-paper"];
eq(GLYPH_NAMES.length, 27, "glyph roster has 27 names (21 originals + check + seed + 3 mode glyphs + refresh)");
eq([...GLYPH_NAMES].sort(), [...GLYPH_NAMES].sort().filter((v, i, a) => a.indexOf(v) === i), "glyph roster has no duplicates");
eq(Object.keys(GLYPH_SETS).sort(), [...THEMES].sort(), `GLYPH_SETS keys are exactly the ${THEMES.length} themes`);
for (const theme of THEMES) {
  const set = GLYPH_SETS[theme];
  ok(set && typeof set === "object", `${theme} glyph set exists`);
  if (!set) continue;
  for (const prop of ["viewBox", "fill", "stroke", "strokeWidth", "linecap", "linejoin"]) {
    ok(set.render?.[prop] !== undefined && set.render[prop] !== "", `${theme} render.${prop} present`);
  }
  eq(Object.keys(set.glyphs ?? {}).sort(), [...GLYPH_NAMES].sort(), `${theme} has exactly the ${GLYPH_NAMES.length} glyph names`);
  for (const name of GLYPH_NAMES) {
    const nodes = set.glyphs[name];
    ok(Array.isArray(nodes) && nodes.length > 0, `${theme}/${name} is a non-empty node list`);
    if (!Array.isArray(nodes)) continue;
    for (const node of nodes) {
      if (node.tag === "path") ok(typeof node.d === "string" && node.d.length > 0, `${theme}/${name} path has d`);
      else if (node.tag === "rect") ok(node.width > 0 && node.height > 0 && Number.isFinite(node.x) && Number.isFinite(node.y), `${theme}/${name} rect has positive size`);
      else if (node.tag === "circle") ok(node.r > 0 && Number.isFinite(node.cx) && Number.isFinite(node.cy), `${theme}/${name} circle has positive r`);
      else ok(false, `${theme}/${name} unknown node tag ${node.tag}`);
      if (node.cls !== undefined) ok(GLYPH_CLS.includes(node.cls), `${theme}/${name} cls ${node.cls} is a known paint class`);
      if (node.op !== undefined) ok(node.op > 0 && node.op <= 1, `${theme}/${name} op in (0,1]`);
    }
  }
}
const glyphJson = (theme, name) => JSON.stringify(GLYPH_SETS[theme].glyphs[name]);
for (const name of ["plus", "layers", "diff", "grid", "check", "seed"]) {
  const distinct = new Set(THEMES.map((t) => glyphJson(t, name))).size;
  ok(distinct === THEMES.length, `${name} differs across all ${THEMES.length} sets (got ${distinct} distinct)`);
}
ok(GLYPH_SETS.atelier.render.fill === "currentColor" && GLYPH_SETS.pixel.render.fill === "currentColor" && GLYPH_SETS.swiss.render.fill === "currentColor" && GLYPH_SETS.retro.render.fill === "currentColor", "filled sets (incl. retro) paint with currentColor");
ok(GLYPH_SETS.drafting.render.fill === "none" && GLYPH_SETS.drafting.render.stroke === "currentColor", "drafting is the stroke set");

// themes.css must define every paint class glyphs.js can emit.
for (const cls of GLYPH_CLS) {
  ok(css.includes(`.${cls} {`) || css.includes(`.${cls}{`), `themes.css defines .${cls}`);
}

// ---- offline page parity (P7): the static offline page cannot load the app bundle, so
// offline.css carries a deliberate hex-exact token subset; every var it defines must match
// the themes.css block for the same theme/mode, and theme-init.js must be in the SW shell.
const offlineCss = readFileSync(join(root, "public/offline.css"), "utf8");
const offlineBlocks = new Map();
for (const match of offlineCss.matchAll(/html\[data-theme="(\w+)"\]\[data-mode="(\w+)"\] \{([\s\S]*?)\n\}/g)) {
  const vars = {};
  for (const decl of match[3].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[decl[1]] = decl[2].trim();
  offlineBlocks.set(`${match[1]}/${match[2]}`, vars);
}
eq([...offlineBlocks.keys()].sort(), [...blocks.keys()].sort(), `offline.css defines all ${THEMES.length * 2} theme/mode blocks (${THEMES.length} themes)`);
// Explicit retro offline parity (the loop below checks every offline var against themes.css):
for (const mode of ["light", "dark"]) {
  const offlineRetro = offlineBlocks.get(`retro/${mode}`);
  ok(Boolean(offlineRetro), `offline retro/${mode} block exists`);
  ok(offlineRetro?.["--crt-op"] === "1" && offlineRetro["--crt-op"] === blocks.get(`retro/${mode}`)?.["--crt-op"], `offline retro/${mode} --crt-op matches themes.css (got ${offlineRetro?.["--crt-op"]})`);
  ok(offlineRetro?.["--crt-line"] === blocks.get(`retro/${mode}`)?.["--crt-line"], `offline retro/${mode} --crt-line matches themes.css (got ${offlineRetro?.["--crt-line"]})`);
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
ok(themeInitJs.includes('"retro"'), "theme-init.js THEMES includes retro");
ok(themeInitJs.includes("prefers-color-scheme: dark"), "theme-init.js resolves Auto via matchMedia");
ok(themeInitJs.includes("src/theme/themeStore.js"), "theme-init.js header names themeStore.js as its sync source");
const swJs = readFileSync(join(root, "public/sw.js"), "utf8");
ok(swJs.includes('"/theme-init.js"'), "sw.js SHELL includes /theme-init.js");
ok(swJs.includes('"/apple-touch-icon.png"'), "sw.js SHELL includes /apple-touch-icon.png");
ok(swJs.includes("gridplace-v9"), "sw.js cache bumped to gridplace-v9");
ok(!swJs.includes("gridplace-v8"), "sw.js no longer uses gridplace-v8");
ok(!swJs.includes("gridplace-v7"), "sw.js no longer uses gridplace-v7");
ok(!swJs.includes("gridplace-v6"), "sw.js no longer uses gridplace-v6");
ok(swJs.includes('"/fonts/press-start-2p-400.woff2"'), "sw.js SHELL includes the self-hosted Press Start 2P font");
ok(swJs.includes('"/fonts/vt323-400.woff2"'), "sw.js SHELL includes the self-hosted VT323 font");
const offlineHtml = readFileSync(join(root, "public/offline.html"), "utf8");
ok(offlineHtml.includes('<script src="/theme-init.js" defer></script>'), "offline.html loads theme-init.js deferred");
ok(offlineHtml.includes("viewport-fit=cover"), "offline.html covers the notch (viewport-fit=cover)");
ok(offlineHtml.includes('data-theme="atelier" data-mode="light"'), "offline.html carries atelier/light static defaults");
const indexHtml = readFileSync(join(root, "index.html"), "utf8");
ok(indexHtml.includes('<script src="/theme-init.js"></script>'), "index.html loads theme-init.js (blocking, in head, before first paint)");
ok(offlineCss.includes('font-family: "Press Start 2P"') && offlineCss.includes('font-family: "VT323"') && offlineCss.includes('font-family: "Pixelify Sans"'), "offline.css carries the display @font-face rules");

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
    ok(ratio(parseColor(vars["--faint"]), surface) >= 4.5, `${key} --faint on --surface >= 4.5:1 (got ${ratio(parseColor(vars["--faint"]), surface).toFixed(2)})`);
    const accentSoft = over(parseColor(vars["--accent-soft"]), surface);
    ok(ratio(parseColor(vars["--accent-on-soft-hi"]), accentSoft) >= 4.5, `${key} --accent-on-soft-hi on --accent-soft >= 4.5:1 (got ${ratio(parseColor(vars["--accent-on-soft-hi"]), accentSoft).toFixed(2)})`);
    ok(ratio(parseColor(vars["--accent-on-soft-hi"]), parseColor(vars["--surface-2"])) >= 4.5, `${key} --accent-on-soft-hi on --surface-2 >= 4.5:1 (got ${ratio(parseColor(vars["--accent-on-soft-hi"]), parseColor(vars["--surface-2"])).toFixed(2)})`);
    ok(ratio(parseColor(vars["--ink"]), bg) >= 4.5, `${key} --ink on --bg >= 4.5:1`);
  }
}

console.log(`\n${passed} themes checks passed${failed ? `, ${failed} failed` : ""}`);
if (failed) process.exitCode = 1;
