// Gridplace service worker. Makes the app installable and lets it open offline.
// - pages: network first (so a new deploy shows up at once), cached shell or a minimal offline page
// - /assets/* (hashed, never change): cache first, at most MAX_ASSETS of them
// - the fixed-name shell files (offline.css, theme-init.js, fonts, icons): stale-while-revalidate.
//   Their names never change, so cache-first would serve a stale copy forever after an edit that
//   forgot to bump CACHE; SWR serves the cached copy at once and refreshes it in the background.
// - everything else, including the live wplace tiles from another site: not touched
//
// Install is best effort per file: one unreachable icon or asset must not stop the worker from
// installing, or a flaky network would leave the app with no offline support at all.
const CACHE = "gridplace-v16";
const SHELL = [
  "/", "/offline.html", "/offline.css", "/theme-init.js", "/manifest.webmanifest", "/favicon.svg",
  "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png",
  "/fonts/inter-var.woff2", "/fonts/jetbrains-mono-400.woff2", "/fonts/jetbrains-mono-500.woff2", "/fonts/jetbrains-mono-600.woff2",
  "/fonts/press-start-2p-400.woff2", "/fonts/vt323-400.woff2", "/fonts/pixelify-sans-var.woff2",
];
const MAX_ASSETS = 12;   // hashed files kept; every deploy adds new ones, so the oldest are dropped

const OFFLINE_HTML = `<!doctype html><html lang="en" data-theme="paper" data-mode="light" data-palette="paper"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Gridplace is offline</title>
<link rel="stylesheet" href="/offline.css">
<script src="/theme-init.js" defer></script>
</head><body><main><h1>Gridplace is offline</h1><p>Your saved board is still in this browser. Open the app again when the connection is back.</p></main></body></html>`;
const offlineResponse = () => new Response(OFFLINE_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } });

// Stores a good response, never an error page: an outage must not replace the working copy.
// The body a Cache returns is already decoded, so the encoding headers must go with it; leaving
// `content-encoding: gzip` on a plain body makes the browser fail the asset (net::ERR_FAILED).
function decoded(response) {
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  headers.delete("vary");   // stored under a bare URL: a Vary header would make it unmatchable
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function put(cache, request, response) {
  if (!response || !response.ok) return;
  try { await cache.put(request, decoded(response.clone())); } catch { /* quota or opaque response */ }
}

async function remember(request, response) {
  const cache = await caches.open(CACHE);
  await put(cache, request, response);
  const assets = (await cache.keys()).filter((key) => new URL(key.url).pathname.startsWith("/assets/"));
  await Promise.allSettled(assets.slice(0, -MAX_ASSETS).map((key) => cache.delete(key)));   // keys() is oldest first
}

// Fetches and stores one URL. A failure is local to that file.
async function cacheUrl(cache, url) {
  try {
    const response = await fetch(url, { cache: "reload" });
    await put(cache, url, response);
  } catch { /* that file waits for the next visit */ }
}

// The page's own scripts and styles are requested before this worker controls the page, so they would
// never be cached on a first visit. Reading them out of the page lets it open offline straight away.
async function precache() {
  const cache = await caches.open(CACHE);
  let page = "";
  try {
    const response = await fetch("/", { cache: "reload" });
    if (response.ok) {
      page = await response.clone().text();
      await put(cache, "/", response);
    }
  } catch { /* offline install: the shell below is still tried */ }

  const assets = [...page.matchAll(/["'](\/assets\/[^"']+)["']/g)].map((match) => match[1]);
  await Promise.allSettled([...new Set([...SHELL, ...assets])].map((url) => cacheUrl(cache, url)));

  // A worker that installed while the network was down has no app shell; the offline page is the
  // honest thing to show at "/" instead of a network error.
  if (!(await cache.match("/"))) {
    const fallback = await cache.match("/offline.html");
    if (fallback) await put(cache, "/", fallback);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        event.waitUntil(remember("/", response));
        return response;
      } catch {
        return (await caches.match("/")) || (await caches.match("/offline.html")) || offlineResponse();
      }
    })());
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith((async () => {
      const hit = await caches.match(request, { ignoreVary: true });
      if (hit) return hit;
      try {
        const response = await fetch(request);
        event.waitUntil(remember(request, response));
        return response;
      } catch {
        return Response.error();   // an uncached asset offline: let the browser show the miss
      }
    })());
    return;
  }

  if (SHELL.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(request, { ignoreVary: true });
      if (hit) {
        // Serve the cached copy at once and refresh it in the background: fixed names would
        // otherwise pin stale bytes until someone remembers to bump CACHE.
        event.waitUntil((async () => {
          try {
            const response = await fetch(request);
            await put(cache, request, response);
          } catch { /* offline: the cached copy just served stands */ }
        })());
        return hit;
      }
      try {
        const response = await fetch(request);
        event.waitUntil(remember(request, response));
        return response;
      } catch {
        return Response.error();   // an uncached shell file offline: let the browser show the miss
      }
    })());
  }
});
