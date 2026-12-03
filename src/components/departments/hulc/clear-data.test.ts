import { describe, expect, it, vi } from "vitest";
import { HULC_CLEAR_MESSAGE, clearHulcData, type ClearDeps } from "./clear-data";

/** A Storage stand-in. */
function fakeStorage(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: vi.fn((key: string) => {
      map.delete(key);
    }),
  };
}

function fakeCaches(names: string[]) {
  const live = new Set(names);
  return {
    live,
    keys: vi.fn(async () => Array.from(live)),
    delete: vi.fn(async (name: string) => live.delete(name)),
  };
}

function fakeIdb(listed: string[] | null) {
  const deleted: string[] = [];
  return {
    deleted,
    deleteDatabase: vi.fn((name: string) => {
      deleted.push(name);
      const req = { onsuccess: null as null | (() => void), onerror: null as unknown, onblocked: null as unknown };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    }),
    databases: listed ? vi.fn(async () => listed.map((name) => ({ name }))) : undefined,
  };
}

function worker(scriptURL = "https://hub.example/hulc-sw.js") {
  return { scriptURL, postMessage: vi.fn() };
}

function allDeps() {
  const controller = worker();
  const active = worker();
  const waiting = worker();
  const other = worker("https://hub.example/store-sw.js");
  const hulcReg = {
    scope: "https://hub.example/departments/hulk/follow-up",
    active,
    waiting,
    installing: null,
    unregister: vi.fn(async () => true),
  };
  const storeReg = {
    scope: "https://hub.example/store/library/",
    active: other,
    waiting: null,
    installing: null,
    unregister: vi.fn(async () => true),
  };
  const deps = {
    clearOutboxes: vi.fn(async () => undefined),
    localStorage: fakeStorage({ "hulc:user": "u-1", "hulc-draft": "x", "sb-auth-token": "keep", theme: "light" }),
    sessionStorage: fakeStorage({ hulcTab: "night", other: "keep" }),
    caches: fakeCaches(["hulc-static-v2", "hulc-shell-v2", "hulc-pages-v1", "hub-static", "workbox-precache"]),
    indexedDB: fakeIdb(["hulc-host-outbox", "hulc-something", "supabase-auth", "hulcx"]),
    serviceWorker: {
      controller,
      getRegistrations: vi.fn(async () => [hulcReg, storeReg]),
    },
  };
  return { deps, controller, active, waiting, other, hulcReg, storeReg };
}

describe("clearHulcData", () => {
  it("clears outboxes, hulc- caches, hulc* storage keys and hulc- databases, and tells then unregisters only the HULC worker", async () => {
    const { deps, controller, active, waiting, other, hulcReg, storeReg } = allDeps();
    const result = await clearHulcData({ reason: "signed_out" }, deps as ClearDeps);
    expect(result).toEqual({ reason: "signed_out", scope: "all", failed: [] });
    expect(deps.clearOutboxes).toHaveBeenCalledTimes(1);
    expect(Array.from(deps.caches.live).sort()).toEqual(["hub-static", "workbox-precache"]);
    expect(Array.from(deps.localStorage.map.keys()).sort()).toEqual(["sb-auth-token", "theme"]);
    expect(Array.from(deps.sessionStorage.map.keys())).toEqual(["other"]);
    expect(deps.indexedDB.deleted.sort()).toEqual(
      ["hulc-card-outbox", "hulc-connect-outbox", "hulc-host-outbox", "hulc-outbox", "hulc-something"].sort()
    );
    expect(deps.indexedDB.deleted).not.toContain("supabase-auth");
    expect(deps.indexedDB.deleted).not.toContain("hulcx");
    for (const w of [controller, active, waiting]) expect(w.postMessage).toHaveBeenCalledWith(HULC_CLEAR_MESSAGE);
    expect(HULC_CLEAR_MESSAGE).toEqual({ type: "hulc:clear" });
    expect(other.postMessage).not.toHaveBeenCalled();
    expect(hulcReg.unregister).toHaveBeenCalledTimes(1);
    expect(storeReg.unregister).not.toHaveBeenCalled();
  });

  it("unregisters a HULC registration matched only by scope, and leaves an unknown registration alone", async () => {
    const { deps, other } = allDeps();
    const card = {
      scope: "https://hub.example/connect/hulc/",
      active: { postMessage: vi.fn() },
      waiting: null,
      installing: null,
      unregister: vi.fn(async () => true),
    };
    const unknown = {
      scope: "https://hub.example/",
      active: { postMessage: vi.fn() },
      waiting: null,
      installing: null,
      unregister: vi.fn(async () => true),
    };
    await clearHulcData(
      { reason: "sign_out" },
      { ...deps, serviceWorker: { controller: null, getRegistrations: vi.fn(async () => [card, unknown]) } } as unknown as ClearDeps
    );
    expect(card.unregister).toHaveBeenCalledTimes(1);
    expect(unknown.unregister).not.toHaveBeenCalled();
    expect(unknown.active.postMessage).not.toHaveBeenCalled();
    expect(other.postMessage).not.toHaveBeenCalled();
  });

  it("deletes the known outbox databases by name when the browser can't list databases", async () => {
    const { deps } = allDeps();
    const idb = fakeIdb(null);
    await clearHulcData({ reason: "role_lost" }, { ...deps, indexedDB: idb } as ClearDeps);
    expect(idb.deleted.sort()).toEqual(["hulc-card-outbox", "hulc-connect-outbox", "hulc-host-outbox", "hulc-outbox"]);
  });

  it("one failing step never stops the others, and it always resolves", async () => {
    const { deps, controller } = allDeps();
    const broken = {
      ...deps,
      clearOutboxes: vi.fn(async () => {
        throw new Error("idb gone");
      }),
      caches: {
        keys: vi.fn(async () => {
          throw new Error("SecurityError");
        }),
        delete: vi.fn(),
      },
    };
    const result = await clearHulcData({ reason: "user_mismatch" }, broken as unknown as ClearDeps);
    expect(result.failed.sort()).toEqual(["caches", "outbox"]);
    expect(Array.from(deps.localStorage.map.keys()).sort()).toEqual(["sb-auth-token", "theme"]);
    expect(deps.indexedDB.deleted).toContain("hulc-host-outbox");
    expect(controller.postMessage).toHaveBeenCalled();
  });

  it("a throwing storage, service worker or database still lets the rest run", async () => {
    const { deps } = allDeps();
    const throwingStorage = {
      get length(): number {
        throw new Error("blocked");
      },
      key: () => null,
      removeItem: () => undefined,
    };
    const result = await clearHulcData(
      { reason: "signed_out" },
      {
        ...deps,
        localStorage: throwingStorage,
        serviceWorker: {
          // A HULC worker (by script) whose postMessage throws.
          controller: {
            scriptURL: "https://hub.example/hulc-sw.js",
            postMessage: () => {
              throw new Error("dead");
            },
          },
        },
        indexedDB: {
          deleteDatabase: () => {
            throw new Error("nope");
          },
        },
      } as unknown as ClearDeps
    );
    expect(result.failed.sort()).toEqual(["local_storage", "service_worker"]);
    expect(Array.from(deps.sessionStorage.map.keys())).toEqual(["other"]);
    expect(Array.from(deps.caches.live).sort()).toEqual(["hub-static", "workbox-precache"]);
  });

  it("with nothing available (SSR), it resolves and does nothing", async () => {
    await expect(clearHulcData({ reason: "signed_out" }, {})).resolves.toEqual({ reason: "signed_out", scope: "all", failed: [] });
  });
});

describe("clearHulcData only ever touches HULC's own things", () => {
  /** A device shared with the Store, the cart and Fleet drafts. Fake values only. */
  function sharedDevice() {
    return {
      clearOutboxes: vi.fn(async () => undefined),
      localStorage: fakeStorage({
        "hulc:user": "u-1",
        "hulc:agreement": "1",
        cart: "[{\"sku\":\"FAKE-1\"}]",
        "fleet-draft:1": "{\"km\":1}",
        "application-draft:1": "{\"step\":2}",
        "ffsa-theme": "light",
        "sb-hub-auth-token": "keep",
      }),
      sessionStorage: fakeStorage({ "hulc:tab": "night", cart: "keep", "fleet-draft:2": "keep" }),
      caches: fakeCaches(["hulc-static-v3", "hulc-shell-v3", "ffsa-store-v1", "ffsa-store-device", "store-static-v2", "workbox-precache"]),
      indexedDB: fakeIdb(["hulc-host-outbox", "hulc-card-outbox", "ffsa-store", "fleet-drafts", "keyval-store"]),
      serviceWorker: null,
    };
  }

  it("scope all (sign-out): hulc- caches, hulc* keys and hulc* databases go; the Store, cart, Fleet and others SURVIVE", async () => {
    const deps = sharedDevice();
    await clearHulcData({ reason: "sign_out" }, deps as ClearDeps);
    expect(Array.from(deps.caches.live).sort()).toEqual(["ffsa-store-device", "ffsa-store-v1", "store-static-v2", "workbox-precache"]);
    // Only named deletes, never "delete everything keys() returned".
    for (const [name] of deps.caches.delete.mock.calls) expect(name.startsWith("hulc-")).toBe(true);
    expect(Array.from(deps.localStorage.map.keys()).sort()).toEqual(["application-draft:1", "cart", "ffsa-theme", "fleet-draft:1", "sb-hub-auth-token"]);
    expect(Array.from(deps.sessionStorage.map.keys()).sort()).toEqual(["cart", "fleet-draft:2"]);
    for (const name of deps.indexedDB.deleted) expect(name.startsWith("hulc")).toBe(true);
    expect(deps.indexedDB.deleted).toEqual(expect.arrayContaining(["hulc-host-outbox", "hulc-card-outbox"]));
    for (const keep of ["ffsa-store", "fleet-drafts", "keyval-store"]) expect(deps.indexedDB.deleted).not.toContain(keep);
  });

  it("scope user (the public card): the host's data goes, the card's public queue and everything non-HULC stay", async () => {
    const deps = sharedDevice();
    const result = await clearHulcData({ reason: "public_page", scope: "user" }, deps as ClearDeps);
    expect(result).toEqual({ reason: "public_page", scope: "user", failed: [] });
    expect(deps.indexedDB.deleted).toContain("hulc-host-outbox");
    expect(deps.indexedDB.deleted).not.toContain("hulc-card-outbox");
    for (const keep of ["ffsa-store", "fleet-drafts", "keyval-store"]) expect(deps.indexedDB.deleted).not.toContain(keep);
    expect(deps.localStorage.map.has("hulc:user")).toBe(false);
    expect(Array.from(deps.localStorage.map.keys()).sort()).toEqual(["application-draft:1", "cart", "ffsa-theme", "fleet-draft:1", "sb-hub-auth-token"]);
    expect(Array.from(deps.caches.live).sort()).toEqual(["ffsa-store-device", "ffsa-store-v1", "store-static-v2", "workbox-precache"]);
  });

  it("scope user keeps the card's queue even when the browser can't list databases", async () => {
    const deps = { ...sharedDevice(), indexedDB: fakeIdb(null) };
    await clearHulcData({ reason: "public_page", scope: "user" }, deps as ClearDeps);
    expect(deps.indexedDB.deleted.sort()).toEqual(["hulc-connect-outbox", "hulc-host-outbox", "hulc-outbox"]);
  });
});
