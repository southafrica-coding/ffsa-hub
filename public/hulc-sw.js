/* HULC Follow-up: app shell only. No personal data is ever cached.
 *
 * Registered with one of two scopes (src/components/departments/hulc/sw.ts):
 *   /connect/hulc/                 the public connect card
 *   /departments/hulk/follow-up    the signed-in service (host counter, inbox)
 * so it never controls the rest of the Hub.
 *
 * What it keeps:
 *   - Next's hashed build files (/_next/static/: JS, CSS, fonts), cache-first.
 *   - /hulc-offline.html, a static page with no personal data, fetched at install.
 * What it NEVER keeps: HTML pages (they carry names) and any /api/ response.
 *
 * - Page loads (navigations) inside the scope are network-first and never cached. With no
 *   signal they get /hulc-offline.html. A page already open keeps working from its own state
 *   and the outbox (IndexedDB), which sends when signal returns.
 * - A registration scope without a trailing slash ("/departments/hulk/follow-up") is a bare
 *   prefix to the browser, so it would also catch "/departments/hulk/follow-up-anything". The
 *   worker only treats the exact path, or paths under "<scope>/", as its own (inScope).
 * - Cache names carry CACHE_VERSION. On activate, every "hulc-" cache not of this version is
 *   deleted (including hulc-pages-v1, which held HTML in the first version).
 * - Message { type: "hulc:clear" } (or the old string "hulc:clear"): every "hulc-" cache is
 *   deleted and nothing is re-cached until the next install / activate. Only "hulc-" caches:
 *   other caches on the origin (the Store's "ffsa-store-v1", anyone's) are never touched.
 * - No push.
 */
/** Bump to drop every cache the previous worker kept. */
const CACHE_VERSION = "v3";
const STATIC = "hulc-static-" + CACHE_VERSION;
const SHELL = "hulc-shell-" + CACHE_VERSION;
const KEEP = [STATIC, SHELL];
const OFFLINE_URL = "/hulc-offline.html";

/** Keeps the offline page only if it really is that page (not, say, a redirect to /login). */
async function cacheOfflinePage() {
  const response = await fetch(OFFLINE_URL, { cache: "reload" });
  const type = response.headers.get("content-type") || "";
  if (!response.ok || response.redirected || response.type !== "basic" || !type.includes("text/html")) return;
  const cache = await caches.open(SHELL);
  await cache.put(OFFLINE_URL, response);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    cacheOfflinePage()
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

/** HULC's caches start with this. Nothing else on the origin (the Store's, anyone's) is touched. */
const CACHE_PREFIX = "hulc-";

/** Deletes only "hulc-" caches (minus `keep`); never every cache on the origin. */
function deleteHulcCaches(keep) {
  return caches
    .keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && !keep.includes(k)).map((k) => caches.delete(k))));
}

self.addEventListener("activate", (event) => {
  event.waitUntil(deleteHulcCaches(KEEP).then(() => self.clients.claim()));
});

// Sign-out, another person on this phone, or HULC access lost: the page asks for a clean slate.
self.addEventListener("message", (event) => {
  const data = event.data;
  const clear = data === "hulc:clear" || (data && typeof data === "object" && data.type === "hulc:clear");
  if (!clear) return;
  const done = deleteHulcCaches([]).catch(() => undefined);
  if (typeof event.waitUntil === "function") event.waitUntil(done);
});

function scopePath() {
  return new URL(self.registration.scope).pathname;
}

/** The exact scope path, or a path under "<scope>/". Never a sibling that only shares the prefix. */
function inScope(url) {
  const base = scopePath().replace(/\/$/, "");
  return url.pathname === base || url.pathname.startsWith(base + "/");
}

async function offlinePage() {
  const hit = await caches.match(OFFLINE_URL, { cacheName: SHELL });
  if (hit) return hit;
  return new Response("You’re offline. Reload when you have signal.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** Network only for pages: the answer is passed through and never stored. */
async function networkPage(request) {
  try {
    return await fetch(request);
  } catch {
    return offlinePage();
  }
}

/** Only hashed build files: they hold code and styles, never anyone's data. */
async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never cached, never answered from cache.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    if (inScope(url)) event.respondWith(networkPage(request));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  }
});
