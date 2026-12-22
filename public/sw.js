/* KAMI service worker. Hand-written, no build step; served from /sw.js.
 * - Navigations: always the network; offline, a signed-out copy of the app page.
 * - /assets/*: cache-first (hashed, immutable).
 * - GET /api/library: network-first, last good JSON kept for offline reading,
 *   each response tagged with the user the server verified (`x-kami-user`) and
 *   only ever handed back to a request naming that same user.
 * Nothing else under /api/ and nothing cross-origin is ever cached. */
const SHELL_CACHE = "kami-shell-v2";
const ASSET_CACHE = "kami-assets-v2";
const API_CACHE = "kami-api-v2";
const CURRENT = [SHELL_CACHE, ASSET_CACHE, API_CACHE];
const SHELL_KEY = "/__shell";
const SHELL_SOURCE = "/app";
const OWNER = "x-kami-user";
const DAY = 24 * 60 * 60 * 1000;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(refreshShell().catch(() => {}));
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
  const data = event.data || {};
  if (data.type === "kami:clear-user-cache") {
    event.waitUntil(clearLibrary());
  } else if (data.type === "kami:cache-assets" && Array.isArray(data.urls)) {
    event.waitUntil(cacheAssets(data.urls).catch(() => {}));
  }
});

// ---- Offline page ----

const entryScript = (html) => /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1];

function ageOf(response) {
  const at = Date.parse(response.headers.get("date") || "");
  return Number.isFinite(at) ? Date.now() - at : Infinity;
}

/**
 * Keep one app page for offline use. It is fetched without cookies: a page
 * rendered for a signed-in user carries their session claims, which must not
 * outlive the session. It is stored only once every asset it names is stored,
 * so it never points at files a deploy has since removed.
 */
async function refreshShell() {
  const response = await fetch(SHELL_SOURCE, {
    credentials: "omit",
    cache: "no-store",
    headers: { accept: "text/html" },
  });
  const type = response.headers.get("content-type") || "";
  if (!response.ok || response.redirected || !type.includes("text/html")) return;
  const html = await response.clone().text();
  await cacheAssets([...html.matchAll(/"(\/assets\/[^"\\]+)"/g)].map((m) => m[1]));
  const cache = await caches.open(SHELL_CACHE);
  await cache.put(SHELL_KEY, response);
}

/** After a page load: renew the offline page if a new build is out (or daily). */
async function shellSeen(html) {
  const cache = await caches.open(SHELL_CACHE);
  const kept = await cache.match(SHELL_KEY);
  if (kept) {
    const fresh = ageOf(kept) < DAY;
    const sameBuild = entryScript(await kept.text()) === entryScript(html);
    if (fresh && sameBuild) return;
    if (!sameBuild) await dropOldAssets();
  }
  await refreshShell();
}

async function navigate(event) {
  try {
    const response = await fetch(event.request);
    const type = response.headers.get("content-type") || "";
    if (response.ok && type.includes("text/html")) {
      const copy = response.clone();
      event.waitUntil(
        copy
          .text()
          .then(shellSeen)
          .catch(() => {}),
      );
    }
    return response;
  } catch (err) {
    const cached = await caches.match(SHELL_KEY, { cacheName: SHELL_CACHE });
    if (cached) return cached;
    throw err;
  }
}

// ---- Hashed assets ----

async function cacheAssets(urls) {
  const cache = await caches.open(ASSET_CACHE);
  const wanted = new Set();
  for (const raw of urls) {
    const url = new URL(raw, self.location.origin);
    if (url.origin === self.location.origin && url.pathname.startsWith("/assets/")) {
      wanted.add(url.href);
    }
  }
  await Promise.all(
    [...wanted].map(async (href) => {
      if (await cache.match(href, { ignoreVary: true })) return;
      const response = await fetch(href);
      if (!response.ok) throw new Error(`${href}: ${response.status}`);
      await cache.put(href, response);
    }),
  );
}

/** A new build is out: forget files kept for more than a month (still-used ones come back). */
async function dropOldAssets() {
  const cache = await caches.open(ASSET_CACHE);
  for (const request of await cache.keys()) {
    const response = await cache.match(request, { ignoreVary: true });
    if (response && ageOf(response) > 30 * DAY) await cache.delete(request, { ignoreVary: true });
  }
}

async function cacheFirst(event) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(event.request, { ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(event.request);
  if (response.status === 200) {
    const copy = response.clone();
    event.waitUntil(cache.put(event.request, copy).catch(() => {}));
  }
  return response;
}

// ---- The library list ----

/** Bumped on every clear, so a response already on its way can't refill the cache. */
let epoch = 0;
/** Cache writes and clears run one after another. */
let queue = Promise.resolve();

function inTurn(task) {
  queue = queue.then(task, task).catch(() => {});
  return queue;
}

function clearLibrary() {
  epoch += 1;
  return inTurn(() => caches.delete(API_CACHE));
}

function storeLibrary(request, response, startedAt) {
  const isFirstPage = !new URL(request.url).searchParams.has("cursorId");
  return inTurn(async () => {
    if (startedAt !== epoch) return;
    const cache = await caches.open(API_CACHE);
    // A new first page starts the list over: later pages are read again right
    // after it, and pages left by an older list or another user are dropped.
    for (const key of await cache.keys()) {
      const kept = await cache.match(key, { ignoreVary: true });
      const foreign = kept?.headers.get(OWNER) !== response.headers.get(OWNER);
      if (isFirstPage || foreign) await cache.delete(key, { ignoreVary: true });
    }
    await cache.put(request.url, response);
  });
}

async function library(event) {
  const { request } = event;
  const user = request.headers.get(OWNER);
  const startedAt = epoch;
  let response;
  try {
    response = await fetch(request);
  } catch (err) {
    const cache = await caches.open(API_CACHE);
    const hit = user ? await cache.match(request.url, { ignoreVary: true }) : undefined;
    if (hit && hit.headers.get(OWNER) === user) return hit;
    throw err;
  }
  if (response.status === 401) event.waitUntil(clearLibrary());
  else if (response.status === 200 && user && response.headers.get(OWNER) === user) {
    event.waitUntil(storeLibrary(request, response.clone(), startedAt));
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    if (url.pathname.startsWith("/api/")) return;
    event.respondWith(navigate(event));
  } else if (url.pathname === "/api/library") {
    event.respondWith(library(event));
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(event));
  }
});
