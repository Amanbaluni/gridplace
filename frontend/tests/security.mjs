import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Phase 7 — the parts of the security posture that can be checked without a Vercel deployment:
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

const vercel = JSON.parse(read("vercel.json"));
const globalHeaders = vercel.headers.find((entry) => entry.source === "/(.*)").headers;
const header = (name) => globalHeaders.find((entry) => entry.key.toLowerCase() === name.toLowerCase())?.value || "";
const csp = header("Content-Security-Policy");

ok(csp.includes("default-src 'self'"), "CSP defaults to self");
ok(csp.includes("script-src 'self'"), "CSP scripts are same-origin only");
ok(csp.includes("style-src 'self'") && !csp.includes("'unsafe-inline'"), "CSP styles are same-origin, without unsafe-inline");
ok(csp.includes("font-src 'self'") && !csp.includes("fonts.gstatic.com"), "fonts are self-hosted");
ok(/img-src 'self' data: https:\/\/backend\.wplace\.live(;|$)/.test(csp) && !csp.includes("blob:"), "images: self, data: and wplace only");
ok(csp.includes("connect-src 'self'"), "connections stay on this origin");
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

const font = join(root, "public", "fonts", "pixelify-sans-600.woff2");
ok(statSync(font).size > 1024, "the Pixelify woff2 is committed");
const tokens = read("src/styles/tokens.css");
ok(/@font-face[\s\S]*font-family:\s*"Pixelify Sans"[\s\S]*font-display:\s*swap/.test(tokens), "tokens.css defines the self-hosted face with font-display: swap");
ok(!/local\(/.test(tokens), "the face does not trust a local font");

// CSP `style-src 'self'` covers <style> and style attributes. React's `style={{}}` would be the one
// construct that needs 'unsafe-inline'; everything must go through a class or the CSSOM instead.
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(js|jsx)$/.test(name)) out.push(path);
  }
  return out;
}
const offenders = walk(join(root, "src")).filter((path) => /style=\{\{/.test(readFileSync(path, "utf8")));
ok(offenders.length === 0, `no React inline styles (${offenders.map((p) => p.slice(root.length)).join(", ") || "none"})`);

const sw = read("public/sw.js");
ok(sw.includes("/offline.html"), "the service worker caches the offline page");
ok(sw.includes("/fonts/pixelify-sans-600.woff2"), "the service worker caches the font");
ok(/url\.origin !== self\.location\.origin/.test(sw), "the service worker leaves other origins (wplace tiles) alone");
ok(/Promise\.allSettled/.test(sw), "install tolerates an unreachable file");
ok(sw.includes("offlineResponse()"), "offline navigation always has a response");

console.log(`\n${passed} security checks passed${failed ? `, ${failed} failed` : ""}`);
if (failed) process.exitCode = 1;
