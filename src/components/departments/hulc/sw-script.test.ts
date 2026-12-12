/**
 * public/hulc-sw.js, run in a vm sandbox with a fake `caches` and `fetch`: no browser, no
 * network. Checks what it may keep (static files, the offline page) and what it never keeps
 * (HTML pages, /api/), and the clear message.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync(join(process.cwd(), "public/hulc-sw.js"), "utf8");
const OFFLINE = readFileSync(join(process.cwd(), "public/hulc-offline.html"), "utf8");
const ORIGIN = "https://hub.example";

type Handler = (event: Record<string, unknown>) => void;

function fakeCaches(initial: string[] = []) {
  const stores = new Map<string, Map<string, Response>>();
  for (const name of initial) stores.set(name, new Map());
  const keyOf = (req: Request | string) => (typeof req === "string" ? new URL(req, ORIGIN).toString() : req.url);
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      match: async (req: Request | string) => store.get(keyOf(req))?.clone(),
      put: async (req: Request | string, res: Response) => {
        store.set(keyOf(req), res);
      },
      add: async () => {
        throw new Error("use put");
      },
    };
  };
  return {
    stores,
    api: {
      open,
      keys: async () => Array.from(stores.keys()),
      delete: async (name: string) => stores.delete(name),
      match: async (req: Request | string, options?: { cacheName?: string }) => {
        const names = options?.cacheName ? [options.cacheName] : Array.from(stores.keys());
        for (const name of names) {
          const hit = stores.get(name)?.get(keyOf(req));
          if (hit) return hit.clone();
        }
        return undefined;
      },
    },
    /** Every URL stored in any cache. */
    urls: () => Array.from(stores.values()).flatMap((s) => Array.from(s.keys())),
  };
}

function htmlResponse(body: string, init: { redirected?: boolean } = {}) {
  const res = new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  Object.defineProperty(res, "type", { value: "basic" });
  Object.defineProperty(res, "redirected", { value: init.redirected ?? false });
  return res;
}

function staticResponse(body: string) {
  const res = new Response(body, { status: 200, headers: { "content-type": "application/javascript" } });
  Object.defineProperty(res, "type", { value: "basic" });
  return res;
}

function loadWorker({ scope = "/departments/hulk/follow-up", caches = fakeCaches(), fetchImpl }: {
  scope?: string;
  caches?: ReturnType<typeof fakeCaches>;
  fetchImpl: (req: Request | string) => Promise<Response>;
}) {
  const handlers: Record<string, Handler> = {};
  const fetchMock = vi.fn(fetchImpl);
  const self = {
    addEventListener: (type: string, handler: Handler) => {
      handlers[type] = handler;
    },
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
    registration: { scope: `${ORIGIN}${scope}` },
    location: { origin: ORIGIN },
  };
  runInNewContext(SOURCE, { self, caches: caches.api, fetch: fetchMock, Request, Response, URL, Promise, console });
  return { handlers, caches, fetchMock, self };
}

/** Fires an event; resolves to what respondWith got (or undefined) once waitUntil work is done. */
async function fire(handler: Handler, extra: Record<string, unknown>) {
  let responded: Promise<Response> | undefined;
  const waits: Promise<unknown>[] = [];
  handler({
    ...extra,
    respondWith: (p: Promise<Response>) => {
      responded = p;
    },
    waitUntil: (p: Promise<unknown>) => {
      waits.push(p);
    },
  });
  await Promise.all(waits);
  return responded ? await responded : undefined;
}

function navigate(path: string) {
  return { request: { method: "GET", mode: "navigate", url: `${ORIGIN}${path}` } };
}

function get(path: string) {
  const request = new Request(`${ORIGIN}${path}`);
  return { request: Object.assign(request, {}) };
}

describe("hulc-sw.js", () => {
  it("install caches only the offline page (and only if it really is that page)", async () => {
    const w = loadWorker({ fetchImpl: async () => htmlResponse(OFFLINE) });
    await fire(w.handlers.install!, {});
    expect(w.caches.urls()).toEqual([`${ORIGIN}/hulc-offline.html`]);
    expect(w.self.skipWaiting).toHaveBeenCalled();

    const redirected = loadWorker({ fetchImpl: async () => htmlResponse("<html>login</html>", { redirected: true }) });
    await fire(redirected.handlers.install!, {});
    expect(redirected.caches.urls()).toEqual([]);
  });

  it("activate deletes every hulc- cache not of CACHE_VERSION (including hulc-pages-v1, which held HTML)", async () => {
    const caches = fakeCaches(["hulc-pages-v1", "hulc-static-v1", "hulc-static-v2", "hulc-shell-v2", "hulc-static-v3", "hulc-shell-v3", "hub-other"]);
    const w = loadWorker({ caches, fetchImpl: async () => htmlResponse("") });
    await fire(w.handlers.activate!, {});
    expect(Array.from(caches.stores.keys()).sort()).toEqual(["hub-other", "hulc-shell-v3", "hulc-static-v3"]);
  });

  it("a scope without a trailing slash covers its exact path and paths under it, never a sibling prefix", async () => {
    const w = loadWorker({ fetchImpl: async () => htmlResponse("<html></html>") });
    expect(await fire(w.handlers.fetch!, navigate("/departments/hulk/follow-up"))).toBeDefined();
    expect(await fire(w.handlers.fetch!, navigate("/departments/hulk/follow-up/team"))).toBeDefined();
    expect(await fire(w.handlers.fetch!, navigate("/departments/hulk/follow-up-anything"))).toBeUndefined();
    expect(await fire(w.handlers.fetch!, navigate("/departments/hulk/follow-upx/team"))).toBeUndefined();
  });

  it("navigations in scope are network-first and NEVER cached", async () => {
    const w = loadWorker({ fetchImpl: async () => htmlResponse("<html>Sipho Exampleson</html>") });
    const res = await fire(w.handlers.fetch!, navigate("/departments/hulk/follow-up/nights/n1"));
    expect(await res!.text()).toContain("Sipho");
    expect(w.caches.urls()).toEqual([]);
  });

  it("an offline navigation gets hulc-offline.html, never an old page", async () => {
    let online = true;
    const w = loadWorker({
      fetchImpl: async (req) => {
        if (!online) throw new TypeError("Failed to fetch");
        const url = typeof req === "string" ? req : req.url;
        return htmlResponse(url.endsWith("/hulc-offline.html") ? OFFLINE : "<html>Sipho Exampleson</html>");
      },
    });
    await fire(w.handlers.install!, {});
    await fire(w.handlers.fetch!, navigate("/departments/hulk/follow-up"));
    online = false;
    const res = await fire(w.handlers.fetch!, navigate("/departments/hulk/follow-up"));
    const body = await res!.text();
    expect(body).toContain("You’re offline");
    expect(body).not.toContain("Sipho");
  });

  it("never touches /api/ (no respondWith, nothing cached), nor POSTs or other origins", async () => {
    const w = loadWorker({ fetchImpl: async () => staticResponse("{}") });
    expect(await fire(w.handlers.fetch!, get("/api/departments/hulk/hulc/inbox"))).toBeUndefined();
    expect(await fire(w.handlers.fetch!, { request: { method: "POST", mode: "cors", url: `${ORIGIN}/_next/static/x.js` } })).toBeUndefined();
    expect(await fire(w.handlers.fetch!, { request: { method: "GET", mode: "cors", url: "https://other.example/_next/static/x.js" } })).toBeUndefined();
    expect(w.fetchMock).not.toHaveBeenCalled();
    expect(w.caches.urls()).toEqual([]);
  });

  it("the QR link (it carries the card token), held answers (prayer text), the card header and the card POST are never seen or cached", async () => {
    for (const scope of ["/departments/hulk/follow-up", "/connect/hulc/"]) {
      const w = loadWorker({ scope, fetchImpl: async () => staticResponse("{}") });
      for (const path of [
        "/api/departments/hulk/hulc/nights/n-1/connect-link",
        "/api/departments/hulk/hulc/nights/n-1/held-captures",
        "/api/departments/hulk/hulc/my-people",
        "/api/hulc/connect?token=MadeUpToken_0123456789abcdefghij",
      ]) {
        expect(await fire(w.handlers.fetch!, get(path)), path).toBeUndefined();
      }
      expect(await fire(w.handlers.fetch!, { request: { method: "POST", mode: "cors", url: `${ORIGIN}/api/hulc/connect` } })).toBeUndefined();
      expect(w.fetchMock).not.toHaveBeenCalled();
      expect(w.caches.urls()).toEqual([]);
    }
  });

  it("navigations outside the scope are left alone", async () => {
    const w = loadWorker({ fetchImpl: async () => htmlResponse("<html></html>") });
    expect(await fire(w.handlers.fetch!, navigate("/dashboard"))).toBeUndefined();
  });

  it("/_next/static/ is cache-first", async () => {
    const w = loadWorker({ fetchImpl: async () => staticResponse("console.log(1)") });
    await fire(w.handlers.fetch!, get("/_next/static/chunks/app.js"));
    await fire(w.handlers.fetch!, get("/_next/static/chunks/app.js"));
    expect(w.fetchMock).toHaveBeenCalledTimes(1);
    expect(w.caches.urls()).toEqual([`${ORIGIN}/_next/static/chunks/app.js`]);
  });

  it("{ type: 'hulc:clear' } and the old 'hulc:clear' string delete every hulc- cache", async () => {
    for (const data of [{ type: "hulc:clear" }, "hulc:clear"]) {
      const caches = fakeCaches(["hulc-static-v2", "hulc-shell-v2", "hulc-pages-v1", "hub-other"]);
      const w = loadWorker({ caches, fetchImpl: async () => staticResponse("") });
      await fire(w.handlers.message!, { data });
      expect(Array.from(caches.stores.keys()), JSON.stringify(data)).toEqual(["hub-other"]);
    }
    const caches = fakeCaches(["hulc-static-v2"]);
    const w = loadWorker({ caches, fetchImpl: async () => staticResponse("") });
    await fire(w.handlers.message!, { data: { type: "something-else" } });
    expect(Array.from(caches.stores.keys())).toEqual(["hulc-static-v2"]);
  });

  it("the clear message deletes ONLY hulc- caches: the Store's and every other cache survive", async () => {
    const caches = fakeCaches(["hulc-static-v3", "hulc-shell-v3", "ffsa-store-v1", "store-static-v2", "workbox-precache", "hulcx"]);
    const deleteSpy = vi.spyOn(caches.api, "delete");
    const w = loadWorker({ caches, fetchImpl: async () => staticResponse("") });
    await fire(w.handlers.message!, { data: { type: "hulc:clear" } });
    expect(Array.from(caches.stores.keys()).sort()).toEqual(["ffsa-store-v1", "hulcx", "store-static-v2", "workbox-precache"]);
    for (const [name] of deleteSpy.mock.calls) expect(String(name).startsWith("hulc-")).toBe(true);
    // A message event without waitUntil (an odd host) still clears and never throws.
    const bare = fakeCaches(["hulc-static-v3", "ffsa-store-v1"]);
    const w2 = loadWorker({ caches: bare, fetchImpl: async () => staticResponse("") });
    expect(() => w2.handlers.message!({ data: "hulc:clear" })).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(Array.from(bare.stores.keys())).toEqual(["ffsa-store-v1"]);
  });

  it("activate keeps every non-hulc- cache too", async () => {
    const caches = fakeCaches(["hulc-static-v2", "ffsa-store-v1", "workbox-precache"]);
    const w = loadWorker({ caches, fetchImpl: async () => staticResponse("") });
    await fire(w.handlers.activate!, {});
    expect(Array.from(caches.stores.keys()).sort()).toEqual(["ffsa-store-v1", "workbox-precache"]);
  });

  it("the source never puts a page or an /api/ answer in a cache", () => {
    // The only cache writes are the offline page and /_next/static/ files.
    const puts = SOURCE.match(/\.put\([^;]*;/g) ?? [];
    expect(puts).toEqual([".put(OFFLINE_URL, response);", ".put(request, response.clone());"]);
    // Cache names are built from one version constant.
    expect(SOURCE).toMatch(/const CACHE_VERSION = "v3";/);
    expect(SOURCE).toMatch(/const STATIC = "hulc-static-" \+ CACHE_VERSION;/);
    expect(SOURCE).toMatch(/const SHELL = "hulc-shell-" \+ CACHE_VERSION;/);
    // No cache for pages any more (hulc-pages-v1 is only ever deleted).
    expect(SOURCE).not.toMatch(/const \w+ = "hulc-pages/);
  });
});

describe("hulc-offline.html", () => {
  it("is static: no personal data, no script that fetches, a Reload control", () => {
    expect(OFFLINE).toContain(
      "You’re offline. Anything already counted or added on this phone is saved and sends when you’re back. Reload when"
    );
    expect(OFFLINE).not.toMatch(/<script/i);
    expect(OFFLINE).not.toMatch(/fetch\(|XMLHttpRequest|\/api\//);
    expect(OFFLINE).toMatch(/<a class="button" href="">Reload<\/a>/);
  });
});
