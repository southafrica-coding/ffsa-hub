/* HULC Follow-up — offline fallback.
 *
 * Registered with one of two scopes (src/components/departments/hulc/sw.ts):
 *   /connect/hulc/                 the public connect card
 *   /departments/hulk/follow-up    the signed-in service (host counter, inbox)
 * so it never controls the rest of the Hub.
 *
 * - Page loads (navigations) inside the scope are network-first. A good page is kept, and
 *   when there is no signal the last good copy of that page (or of the scope) is shown, so
 *   the counter and the card still open; their own outbox (IndexedDB) does the sending.
 * - Next's hashed build files (/_next/static/) are cached as they load, so that page works.
 * - /api/ responses are NEVER cached or answered from cache. Nothing else is touched.
 * - No push.
 */
const PAGES = "hulc-pages-v1";
const STATIC = "hulc-static-v1";
const KEEP = [PAGES, STATIC];

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("hulc-") && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Signing out or switching people on a shared phone: the page can ask for a clean slate.
self.addEventListener("message", (event) => {
  if (event.data === "hulc:clear") event.waitUntil(Promise.all(KEEP.map((name) => caches.delete(name))));
});

function scopePath() {
  return new URL(self.registration.scope).pathname;
}

function inScope(url) {
  const scope = scopePath();
  return url.pathname === scope.replace(/\/$/, "") || url.pathname.startsWith(scope);
}

/** The "last good page" slot for this registration's scope. */
function lastGoodKey() {
  return new URL(`/__hulc-last-good${scopePath()}`, self.location.origin).toString();
}

function pageKey(url) {
  // The page itself, without the query (e.g. ?campusId=) so one copy per page.
  return new URL(url.pathname, url.origin).toString();
}

async function networkFirst(request, url) {
  const cache = await caches.open(PAGES);
  try {
    const response = await fetch(request);
    // Only keep a real page from this origin: not a redirect (e.g. to /login), not an error.
    if (response.ok && response.type === "basic" && !response.redirected) {
      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("text/html")) {
        await cache.put(pageKey(url), response.clone());
        await cache.put(lastGoodKey(), response.clone());
      }
    }
    return response;
  } catch (error) {
    const hit = (await cache.match(pageKey(url))) || (await cache.match(lastGoodKey()));
    if (hit) return hit;
    throw error;
  }
}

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
  // Never cache, never answer from cache.
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    if (inScope(url)) event.respondWith(networkFirst(request, url));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  }
});
