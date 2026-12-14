// Gridplace service worker. Makes the app installable and lets it open offline.
// - pages: network first (so a new deploy shows up at once), cached copy when offline
// - /assets/* (hashed, never change): cache first
// - everything else, including the live wplace tiles from another site: not touched
const CACHE = "gridplace-v1";
const SHELL = ["/", "/manifest.webmanifest", "/favicon.svg", "/icon-192.png", "/icon-512.png"];
const MAX_ASSETS = 12;   // hashed files kept; every deploy adds new ones, so the oldest are dropped

// Stores a good response, never an error page: an outage must not replace the working copy.
function remember(request, response) {
  if (!response.ok) return;
  const copy = response.clone();
  caches.open(CACHE).then(async (cache) => {
    await cache.put(request, copy);
    const assets = (await cache.keys()).filter((key) => new URL(key.url).pathname.startsWith("/assets/"));
    await Promise.all(assets.slice(0, -MAX_ASSETS).map((key) => cache.delete(key)));   // keys() is oldest first
  }).catch(() => {});   // caching is best effort
}

// The page's own scripts and styles are requested before this worker controls the page, so they would
// never be cached on a first visit. Reading them out of the page lets it open offline straight away.
async function precache() {
  const cache = await caches.open(CACHE);
  const page = await (await fetch("/", { cache: "reload" })).text();
  const assets = [...page.matchAll(/["'](\/assets\/[^"']+)["']/g)].map((match) => match[1]);
  await cache.addAll([...SHELL, ...assets]);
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
    event.respondWith(
      fetch(request)
        .then((response) => {
          remember("/", response);
          return response;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  if (url.pathname.startsWith("/assets/") || SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((response) => {
        remember(request, response);
        return response;
      })),
    );
  }
});
