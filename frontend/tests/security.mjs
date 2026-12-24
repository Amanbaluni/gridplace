import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, sep } from "node:path";
import { TILE_HOST } from "../src/services/tileService.js";
import { STATS_CONNECT_SRC } from "../src/services/artStatsConfig.js";
import { PALETTES } from "../src/theme/themeStore.js";

// Phase 7 — the parts of the security posture that can be checked without a Cloudflare deployment:
// the headers file, the self-hosted font, no third-party font link, no React inline styles (so
// `style-src 'self'` can stay strict), and the service worker's offline shell.

let passed = 0, failed = 0;
const ok = (value, name) => {
  if (value) passed++;
  else { failed++; console.error(`  FAIL: ${name}`); }
};

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");

console.log("== security ==");

// Parse public/_headers (Cloudflare Pages format: a path line, then indented
// "Key: value" lines). The global rule is "/*".
const headerRules = {};
{
  let current = null;
  for (const line of read("public/_headers").split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      current = line.trim();
      headerRules[current] = {};
    } else if (current) {
      const m = line.match(/^\s+([^:]+):\s*(.*)$/);
      if (m) headerRules[current][m[1].trim()] = m[2].trim();
    }
  }
}
const globalHeaders = Object.entries(headerRules["/*"] ?? {}).map(([key, value]) => ({ key, value }));
const header = (name) => globalHeaders.find((entry) => entry.key.toLowerCase() === name.toLowerCase())?.value || "";
const csp = header("Content-Security-Policy");

ok(csp.includes("default-src 'self'"), "CSP defaults to self");
ok(csp.includes("script-src 'self'"), "CSP scripts are same-origin only");
ok(csp.includes("style-src 'self'") && !csp.includes("'unsafe-inline'"), "CSP styles are same-origin, without unsafe-inline");
ok(csp.includes("font-src 'self'") && !csp.includes("fonts.gstatic.com"), "fonts are self-hosted");
// The CSP's image allowance and the tile host are one fact kept in two files: the host is imported
// here so a change to either side fails the suite instead of silently tainting every tile.
const imgSrc = (csp.match(/img-src ([^;]*)/) || [])[1]?.trim() || "";
ok(imgSrc === `'self' data: ${TILE_HOST}`, `images: self, data: and ${TILE_HOST} only (found "${imgSrc}")`);
ok(csp.includes(`connect-src 'self' ${STATS_CONNECT_SRC}`), `connections stay on this origin plus the stats Worker pattern ${STATS_CONNECT_SRC} (pinned against artStatsConfig.js)`);
ok(csp.includes("object-src 'none'") && csp.includes("base-uri 'none'") && csp.includes("form-action 'none'") && csp.includes("frame-ancestors 'none'"), "CSP blocks plugins, base changes, forms and framing");
ok(header("Cross-Origin-Opener-Policy") === "same-origin", "COOP is same-origin");
ok(header("Cross-Origin-Resource-Policy") === "same-origin", "CORP is same-origin");
ok(/max-age=\d{7,}/.test(header("Strict-Transport-Security")), "HSTS is at least a year");
ok(header("X-Content-Type-Options") === "nosniff", "MIME sniffing is off");
ok(header("Referrer-Policy") === "strict-origin-when-cross-origin", "referrer is trimmed");
ok(header("X-Frame-Options") === "DENY", "framing is denied for older browsers");

const html = read("index.html");
ok(!/fonts\.(googleapis|gstatic)\.com/.test(html), "index.html makes no Google Fonts request");
ok(html.includes("/src/main.jsx"), "the app still boots from its own module");

const font = join(root, "public", "fonts", "inter-var.woff2");
ok(statSync(font).size > 1024, "the Inter woff2 is committed");
const tokens = read("src/styles/tokens.css");
ok(/@font-face[\s\S]*font-family:\s*"Inter"[\s\S]*font-display:\s*swap/.test(tokens), "tokens.css defines the self-hosted face with font-display: swap");
ok(!/local\(/.test(tokens), "the face does not trust a local font");

// Touch and motion are browser settings, not app decoration: the board alone claims `touch-action`
// (so the page can still be pinch-zoomed), and reduced motion stills the loading sweep instead of
// running it for ever.
const boardCss = read("src/styles/board-canvas.css");
ok(!/html\s*,\s*body\s*\{[^}]*touch-action/.test(tokens), "no global touch-action: the page keeps pinch-zoom");
ok(/\.board\s*\{[^}]*touch-action:\s*none/.test(boardCss), "the board itself still claims touch input");
const reduce = (tokens.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/) || [])[1] || "";
ok(/\.animate-spin[^{]*\{[^}]*infinite/.test(reduce), "reduced motion keeps the spinner turning");
ok(/\.art-tile\.loading::after[^{]*\{[^}]*animation:\s*none/.test(reduce), "and stills the loading sweep");

// Theme hexes live only in the tokens.css fallback, themes.css and palettes.css; component
// stylesheets speak in semantic tokens exclusively, so a theme restyle can never sneak a raw
// colour into panels/board.
const componentCss = [read("src/styles/board-canvas.css"), read("src/index.css")]
  .join("\n");
ok(!/#[0-9a-f]{3,8}\b/i.test(componentCss), "no hex colours outside tokens.css fallback + themes.css + palettes.css");
const themesCss = `${read("src/styles/themes.css")}\n${read("src/styles/palettes.css")}`;
ok((themesCss.match(/html\[data-theme="[^"]+"\]\[data-mode="[^"]+"\] \{/g) || []).length === 2, "themes.css defines the 2 Paper base theme/mode blocks");
for (const [file, theme] of [["src/styles/retri-crt.css", "retri-crt"], ["src/styles/wplace.css", "wplace"]]) {
  const sheet = read(file);
  const want = PALETTES.filter((p) => p.theme === theme).length * 2;
  const found = (sheet.match(new RegExp(`html\\[data-theme="${theme}"\\]\\[data-mode="(light|dark)"\\]\\[data-palette="[^"]+"\\]`, "g")) || []).length;
  ok(found === want, `${file} defines all ${want} ${theme} palette blocks`);
}

// CSP `style-src 'self'` covers <style> and style attributes. React's `style={{}}` would be the one
// construct that needs 'unsafe-inline'; everything must go through a class or the CSSOM instead.
// The same walk rejects the other ways to build markup or run text as code, which the CSP only
// partly covers: one of them appearing is a review decision, not an accident of a regex.
const HTML_SINKS = [
  [/style=\{\{/, "React inline style"],
  [/dangerouslySetInnerHTML/, "dangerouslySetInnerHTML"],
  [/\.innerHTML\s*=/, "innerHTML assignment"],
  [/\.outerHTML\s*=/, "outerHTML assignment"],
  [/\.insertAdjacentHTML\s*\(/, "insertAdjacentHTML"],
  [/\beval\s*\(/, "eval"],
  [/new\s+Function\s*\(/, "new Function"],
  [/javascript:/, "javascript: URL"],
  [/document\.write\s*\(/, "document.write"],
];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(js|jsx)$/.test(name)) out.push(path);
  }
  return out;
}

const sources = walk(join(root, "src"));
const offenders = [];
for (const path of sources) {
  const text = readFileSync(path, "utf8");
  for (const [pattern, label] of HTML_SINKS) {
    if (pattern.test(text)) offenders.push(`${path.slice(root.length)} (${label})`);
  }
}
ok(offenders.length === 0, `no markup or code-injection sinks (${offenders.join(", ") || "none"})`);
// Tailwind arbitrary values must not smuggle hex past the confinement above. The one reviewed
// exemption is the palette registry in themeStore.js: its swatch arrays hold source hexes as
// DATA (preview strips for palettes whose token blocks live in themes.css/palettes.css), not
// as Tailwind arbitrary utilities — the bracket regex cannot tell the two apart.
const hexOffenders = sources.filter((path) => !path.endsWith(`${sep}theme${sep}themeStore.js`) && /\[[^\]\n]*#[0-9a-f]{3,8}\b/i.test(readFileSync(path, "utf8")));
ok(hexOffenders.length === 0, `no arbitrary hex utilities in JSX (${hexOffenders.join(", ") || "none"})`);

// getImageData confinement: the one sanctioned use is the stats path reading
// canvases fed exclusively by Worker-proxied readable tile blobs (see the
// carve-out in AGENTS.md). Everywhere else it would throw on tainted board
// canvases — and silently working around that would break the invariant.
const STATS_PIXEL_FILES = [`${sep}services${sep}artStats.js`, `${sep}services${sep}templateSnap.js`];
const pixelOffenders = sources.filter((path) => /\.getImageData\s*\(/.test(readFileSync(path, "utf8")) && !STATS_PIXEL_FILES.some((f) => path.endsWith(f)));
ok(pixelOffenders.length === 0, `getImageData confined to stats modules (${pixelOffenders.map((p) => p.slice(root.length)).join(", ") || "confined"})`);

// Every persistent key lives under the app's prefix, so `wipeSaved()` clears this app's data and
// nothing else that shares the origin.
const services = sources.filter((path) => path.includes(`${sep}services${sep}`));
const keys = [];
for (const path of services) {
  const text = readFileSync(path, "utf8");
  for (const match of text.matchAll(/(?:local|session)Storage\.(?:getItem|setItem|removeItem)\(\s*["'`]([^"'`]+)/g)) {
    if (!match[1].startsWith("gridplace-")) keys.push(`${path.slice(root.length)}: ${match[1]}`);
  }
}
ok(keys.length === 0, `every storage key in src/services is prefixed (${keys.join(", ") || "all prefixed"})`);

const sw = read("public/sw.js");
ok((sw.match(/event\.waitUntil\(remember\(/g) || []).length >= 2, "every remember() cache write is inside event.waitUntil");
ok(!/^\s+remember\(/m.test(sw), "no fire-and-forget cache write");
ok(sw.includes("/offline.html"), "the service worker caches the offline page");
ok(sw.includes("/offline.css"), "and the stylesheet it needs (style-src 'self')");
const offline = read("public/offline.html");
ok(/<link rel="stylesheet" href="\/offline\.css"/.test(offline), "the offline page loads /offline.css");
ok(!/<style[\s>]/i.test(offline), "the offline page carries no inline styles under the CSP");
ok(!/<style[\s>]/i.test(sw), "the offline fallback carries no inline styles either");
ok(sw.includes("/fonts/inter-var.woff2"), "the service worker caches the font");
ok(/url\.origin !== self\.location\.origin/.test(sw), "the service worker leaves other origins (wplace tiles) alone");
ok(/Promise\.allSettled/.test(sw), "install tolerates an unreachable file");
ok(sw.includes("offlineResponse()"), "offline navigation always has a response");

console.log(`\n${passed} security checks passed${failed ? `, ${failed} failed` : ""}`);
if (failed) process.exitCode = 1;
