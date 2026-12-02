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
  const other = worker("https://hub.example/other-sw.js");
  const deps = {
    clearOutboxes: vi.fn(async () => undefined),
    localStorage: fakeStorage({ "hulc:user": "u-1", "hulc-draft": "x", "sb-auth-token": "keep", theme: "light" }),
    sessionStorage: fakeStorage({ hulcTab: "night", other: "keep" }),
    caches: fakeCaches(["hulc-static-v2", "hulc-shell-v2", "hulc-pages-v1", "hub-static", "workbox-precache"]),
    indexedDB: fakeIdb(["hulc-host-outbox", "hulc-something", "supabase-auth", "hulcx"]),
    serviceWorker: {
      controller,
      getRegistrations: vi.fn(async () => [{ active, waiting }, { active: other, waiting: null }]),
    },
  };
  return { deps, controller, active, waiting, other };
}

describe("clearHulcData", () => {
  it("clears outboxes, hulc- caches, hulc* storage keys and hulc* databases, and tells the service worker", async () => {
    const { deps, controller, active, waiting, other } = allDeps();
    const result = await clearHulcData({ reason: "signed_out" }, deps as ClearDeps);
    expect(result).toEqual({ reason: "signed_out", failed: [] });
    expect(deps.clearOutboxes).toHaveBeenCalledTimes(1);
    expect(Array.from(deps.caches.live).sort()).toEqual(["hub-static", "workbox-precache"]);
    expect(Array.from(deps.localStorage.map.keys()).sort()).toEqual(["sb-auth-token", "theme"]);
    expect(Array.from(deps.sessionStorage.map.keys())).toEqual(["other"]);
    expect(deps.indexedDB.deleted.sort()).toEqual(
      ["hulc-card-outbox", "hulc-connect-outbox", "hulc-host-outbox", "hulc-outbox", "hulc-something", "hulcx"].sort()
    );
    expect(deps.indexedDB.deleted).not.toContain("supabase-auth");
    for (const w of [controller, active, waiting]) expect(w.postMessage).toHaveBeenCalledWith(HULC_CLEAR_MESSAGE);
    expect(HULC_CLEAR_MESSAGE).toEqual({ type: "hulc:clear" });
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
          controller: { postMessage: () => {
            throw new Error("dead");
          } },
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
    await expect(clearHulcData({ reason: "signed_out" }, {})).resolves.toEqual({ reason: "signed_out", failed: [] });
  });
});
