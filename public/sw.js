/* KAMI service worker. Hand-written, no build step; served from /sw.js.
 * - Navigations: network-first, app-route HTML kept as an offline shell.
 * - /assets/*: cache-first (hashed, immutable).
 * - /api/library: network-first, last good JSON kept for offline reading.
 * Nothing else under /api/ and nothing cross-origin is ever cached. */
const SHELL_CACHE = "kami-shell-v1";
const ASSET_CACHE = "kami-assets-v1";
const API_CACHE = "kami-api-v1";
const CURRENT = [SHELL_CACHE, ASSET_CACHE, API_CACHE];
const SHELL_KEY = "/__shell";
// Client-rendered app routes: any of these HTML shells works as offline fallback.
const APP_PREFIXES = [
  "/app",
  "/library",
  "/settings",
  "/read",
  "/vault",
  "/compass",
  "/shelves",
  "/capture",
];

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith("kami-") && !CURRENT.includes(k))
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "kami:clear-user-cache") {
    event.waitUntil(Promise.all([caches.delete(API_CACHE), caches.delete(SHELL_CACHE)]));
  }
});

function isAppPath(pathname) {
  return APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

async function navigate(request, url) {
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected && isAppPath(url.pathname)) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(SHELL_KEY, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await caches.match(SHELL_KEY, { cacheName: SHELL_CACHE });
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function networkFirstApi(request) {
  const cache = await caches.open(API_CACHE);
  try {
    const response = await fetch(request);
    if (response.status === 200) await cache.put(request, response.clone());
    return response;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    if (url.pathname.startsWith("/api/")) return;
    event.respondWith(navigate(request, url));
  } else if (url.pathname === "/api/library") {
    event.respondWith(networkFirstApi(request));
  } else if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/fonts/")) {
    event.respondWith(cacheFirst(request));
  }
});
