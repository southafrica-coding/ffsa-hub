/** @vitest-environment happy-dom */
/**
 * HulcSignOutWatch (admin layout, every admin page) and the connect card's device check.
 * Fake forms, fake storage, fake caches / IndexedDB / auth: no network, no real browser storage.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearHulcData, type ClearArgs, type ClearDeps } from "./clear-data";
import { HulcCardDeviceCheck, clearHostDataOnCard } from "./card-device-check";
import { createMemoryOutboxStore, createOutbox, type OutboxItem, type OutboxSend, type QueuedGuestBody } from "./outbox";
import {
  HULC_USER_KEY,
  checkHulcSessionOnLoad,
  clearIfUserMismatch,
  markSessionGuardMounted,
  type SessionReaderLike,
} from "./session-binding";
import { HulcSessionGuard } from "./session-guard";
import { HulcSignOutWatch, finalOutboxFlush, installHulcSignOutWatch, lastHulcLoadCheck } from "./signout-watch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER_A = "aaaaaaaa-0000-4000-8000-000000000001";
const USER_B = "bbbbbbbb-0000-4000-8000-000000000002";
const NIGHT = "11111111-1111-4111-8111-111111111111";

/** A Storage stand-in with every method the pieces use. */
function fakeStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function fakeCaches(names: string[]) {
  const live = new Set(names);
  return {
    live,
    keys: async () => Array.from(live),
    delete: vi.fn(async (name: string) => live.delete(name)),
  };
}

function fakeIdb(names: string[] | null) {
  const live = new Set(names ?? []);
  const deleted: string[] = [];
  return {
    live,
    deleted,
    deleteDatabase: (name: string) => {
      deleted.push(name);
      live.delete(name);
      const req = { onsuccess: null as null | (() => void), onerror: null as unknown, onblocked: null as unknown };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    databases: names ? async () => Array.from(live, (name) => ({ name })) : undefined,
  };
}

function fakeSession(userId: string | null, error: unknown = null): SessionReaderLike & { getSession: ReturnType<typeof vi.fn> } {
  return {
    getSession: vi.fn(async () => ({ data: { session: userId ? { user: { id: userId } } : null }, error })),
  };
}

/** A shared device: HULC's things plus the Store, cart and Fleet drafts. Fake values only. */
function sharedDevice(user: string | null = USER_A) {
  const localStorage = fakeStorage({
    ...(user ? { [HULC_USER_KEY]: user } : {}),
    cart: "[{\"sku\":\"FAKE-1\"}]",
    "fleet-draft:1": "{\"km\":1}",
    "application-draft:1": "{\"step\":2}",
    "hulc-outbox-meta": "x",
  });
  const sessionStorage = fakeStorage({ "hulc:tab": "night", cart: "keep" });
  const caches = fakeCaches(["hulc-static-v3", "hulc-shell-v3", "ffsa-store-v1", "ffsa-store-device"]);
  const indexedDB = fakeIdb(["hulc-host-outbox", "hulc-card-outbox", "ffsa-store"]);
  const clearDeps = { clearOutboxes: async () => undefined, localStorage, sessionStorage, caches, indexedDB, serviceWorker: null };
  const calls: ClearArgs[] = [];
  const clear = vi.fn(async (args: ClearArgs) => {
    calls.push(args);
    return clearHulcData(args, clearDeps as unknown as ClearDeps);
  });
  return { localStorage, sessionStorage, caches, indexedDB, clear, calls };
}

function expectNonHulcSurvived(d: ReturnType<typeof sharedDevice>) {
  expect(d.localStorage.map.get("cart")).toBe("[{\"sku\":\"FAKE-1\"}]");
  expect(d.localStorage.map.get("fleet-draft:1")).toBe("{\"km\":1}");
  expect(d.localStorage.map.get("application-draft:1")).toBe("{\"step\":2}");
  expect(d.sessionStorage.map.get("cart")).toBe("keep");
  expect(d.caches.live.has("ffsa-store-v1")).toBe(true);
  expect(d.caches.live.has("ffsa-store-device")).toBe(true);
  expect(d.indexedDB.live.has("ffsa-store")).toBe(true);
}

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function signOutForm(action = "/auth/sign-out") {
  const form = document.createElement("form");
  form.setAttribute("action", action);
  form.setAttribute("method", "post");
  document.body.appendChild(form);
  return form;
}

function fireSubmit(form: HTMLFormElement): Event {
  const event = new Event("submit", { bubbles: true, cancelable: true });
  act(() => {
    form.dispatchEvent(event);
  });
  return event;
}

let roots: Root[] = [];
function mount(node: ReactNode) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  roots.push(root);
  act(() => root.render(node));
  return { el, root };
}

afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Sign-out
// ---------------------------------------------------------------------------

describe("HulcSignOutWatch: sign-out on any admin page", () => {
  it("holds the sign-out form, flushes, clears (sign_out, everything HULC), then submits the SAME form once; non-HULC data survives", async () => {
    const d = sharedDevice();
    const order: string[] = [];
    const flush = vi.fn(async () => {
      order.push("flush");
    });
    const submit = vi.fn(() => {
      order.push("submit");
    });
    const clear = vi.fn(async (args: ClearArgs) => {
      order.push("clear");
      return d.clear(args);
    });
    const { el } = mount(
      <HulcSignOutWatch storage={d.localStorage} indexedDB={d.indexedDB} liveOutboxes={() => 0} flush={flush} clear={clear} submit={submit} auth={null} />
    );
    await settle();
    expect(el.innerHTML).toBe("");
    const form = signOutForm();
    const event = fireSubmit(form);
    expect(event.defaultPrevented).toBe(true);
    // A second tap while it works is held back too.
    expect(fireSubmit(form).defaultPrevented).toBe(true);
    await settle();
    expect(order).toEqual(["flush", "clear", "submit"]);
    expect(clear).toHaveBeenCalledWith({ reason: "sign_out", scope: "all" });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(form);
    // HULC's things are gone…
    expect(d.localStorage.map.has(HULC_USER_KEY)).toBe(false);
    expect(d.sessionStorage.map.has("hulc:tab")).toBe(false);
    expect(d.caches.live.has("hulc-static-v3")).toBe(false);
    expect(d.indexedDB.live.has("hulc-host-outbox")).toBe(false);
    expect(d.localStorage.map.has("hulc-outbox-meta")).toBe(false);
    // …and nobody else's: cache "ffsa-store-device", "cart", "fleet-draft:1", "application-draft:1".
    expectNonHulcSurvived(d);
  });

  it("with no HULC data on the phone it does not interfere at all", async () => {
    const d = sharedDevice(null);
    const idb = fakeIdb(["ffsa-store", "fleet-drafts"]);
    const flush = vi.fn(async () => undefined);
    const submit = vi.fn();
    const clear = vi.fn(async () => undefined);
    mount(<HulcSignOutWatch storage={d.localStorage} indexedDB={idb} liveOutboxes={() => 0} flush={flush} clear={clear} submit={submit} auth={null} />);
    await settle(); // the database probe has answered "no HULC database"
    const event = fireSubmit(signOutForm());
    await settle();
    expect(event.defaultPrevented).toBe(false);
    expect(flush).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("other forms are never touched", async () => {
    const d = sharedDevice();
    const clear = vi.fn(async () => undefined);
    mount(<HulcSignOutWatch storage={d.localStorage} indexedDB={d.indexedDB} liveOutboxes={() => 0} flush={async () => undefined} clear={clear} submit={vi.fn()} auth={null} />);
    await settle();
    for (const action of ["/store/checkout", "/auth/sign-out-later", "/api/departments/hulk/hulc/roles"]) {
      expect(fireSubmit(signOutForm(action)).defaultPrevented).toBe(false);
    }
    await settle();
    expect(clear).not.toHaveBeenCalled();
  });

  it("unsure counts as yes: no 'hulc:user' but the browser can't list databases, or an outbox is open", async () => {
    for (const [idb, live] of [
      [fakeIdb(null), 0],
      [fakeIdb([]), 1],
    ] as const) {
      const d = sharedDevice(null);
      const submit = vi.fn();
      const stop = installHulcSignOutWatch({
        target: document,
        storage: d.localStorage,
        indexedDB: idb,
        liveOutboxes: () => live,
        flush: async () => undefined,
        clear: d.clear,
        submit,
        auth: null,
      });
      await settle();
      const event = fireSubmit(signOutForm());
      await settle();
      expect(event.defaultPrevented).toBe(true);
      expect(submit).toHaveBeenCalledTimes(1);
      stop();
      document.body.innerHTML = "";
    }
  });

  it("ONE listener: the watcher mounted twice plus the HULC page's session guard handle a sign-out once", async () => {
    const add = vi.spyOn(document, "addEventListener");
    const d = sharedDevice();
    const flush = vi.fn(async () => undefined);
    const clear = vi.fn(async (args: ClearArgs) => d.clear(args));
    const submit = vi.fn();
    const watch = (
      <HulcSignOutWatch storage={d.localStorage} indexedDB={d.indexedDB} liveOutboxes={() => 0} flush={flush} clear={clear} submit={submit} auth={null} />
    );
    mount(watch);
    mount(watch);
    mount(<HulcSessionGuard userId={USER_A} canUseHulcFollowUp auth={null} storage={d.localStorage} clear={clear} />);
    await settle();
    expect(add.mock.calls.filter(([type]) => type === "submit")).toHaveLength(1);
    const form = signOutForm();
    fireSubmit(form);
    await settle();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(clear.mock.calls.filter(([args]) => args.reason === "sign_out")).toHaveLength(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("the listener goes when the last watcher unmounts", async () => {
    const d = sharedDevice();
    const submit = vi.fn();
    const props = { storage: d.localStorage, indexedDB: d.indexedDB, liveOutboxes: () => 0, flush: async () => undefined, clear: d.clear, submit, auth: null };
    const one = mount(<HulcSignOutWatch {...props} />);
    const two = mount(<HulcSignOutWatch {...props} />);
    await settle();
    act(() => one.root.unmount());
    roots = roots.filter((r) => r !== one.root);
    expect(fireSubmit(signOutForm()).defaultPrevented).toBe(true);
    await settle();
    act(() => two.root.unmount());
    roots = roots.filter((r) => r !== two.root);
    expect(fireSubmit(signOutForm()).defaultPrevented).toBe(false);
  });

  it("a hanging flush is cut off after 3 s; the clear and the submit still happen", async () => {
    vi.useFakeTimers();
    try {
      const d = sharedDevice();
      const submit = vi.fn();
      const stop = installHulcSignOutWatch({
        target: document,
        storage: d.localStorage,
        indexedDB: d.indexedDB,
        liveOutboxes: () => 0,
        flush: () => new Promise(() => undefined),
        clear: d.clear,
        submit,
        auth: null,
      });
      const form = signOutForm();
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(2999);
      expect(submit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10);
      expect(d.calls).toEqual([{ reason: "sign_out", scope: "all" }]);
      expect(submit).toHaveBeenCalledTimes(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is mounted once in the admin layout, with no props", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/(admin)/layout.tsx"), "utf8");
    expect(layout).toContain('import { HulcSignOutWatch } from "@/components/departments/hulc/signout-watch";');
    expect(layout.match(/<HulcSignOutWatch \/>/g)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// The last flush: per user
// ---------------------------------------------------------------------------

function guest(key: string, firstName: string): QueuedGuestBody {
  return { idempotencyKey: key, firstName, lastName: "Exampleson", whatsapp: "+27825550100", responses: [], consentConfirmed: true };
}

describe("finalOutboxFlush", () => {
  it("off a HULC page: opens the stored user's queue; user B's flush never replays user A's items and purges them", async () => {
    const store = createMemoryOutboxStore();
    const a = createOutbox({ store, send: async () => ({ ok: false, code: "offline", retryable: true }), ownerUserId: USER_A });
    await a.enqueueGuest(NIGHT, guest("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Thandi"));
    await a.enqueueCounter(NIGHT, "in_room", 3);
    const sent: OutboxItem[] = [];
    const send: OutboxSend = async (item) => {
      sent.push(item);
      return { ok: true };
    };
    const openOutbox = vi.fn((owner: string) => createOutbox({ store, send, ownerUserId: owner }));
    await finalOutboxFlush({ storage: fakeStorage({ [HULC_USER_KEY]: USER_B }), liveOutboxes: () => 0, openOutbox });
    expect(openOutbox).toHaveBeenCalledWith(USER_B);
    expect(sent).toEqual([]);
    expect(await store.getAll()).toEqual([]);
  });

  it("the stored user's own items are sent", async () => {
    const store = createMemoryOutboxStore();
    const offline = createOutbox({ store, send: async () => ({ ok: false, code: "offline", retryable: true }), ownerUserId: USER_B });
    await offline.enqueueGuest(NIGHT, guest("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Sipho"));
    const sent: OutboxItem[] = [];
    await finalOutboxFlush({
      storage: fakeStorage({ [HULC_USER_KEY]: USER_B }),
      liveOutboxes: () => 0,
      openOutbox: (owner) =>
        createOutbox({
          store,
          send: async (item) => {
            sent.push(item);
            return { ok: true };
          },
          ownerUserId: owner,
        }),
    });
    expect(sent.map((i) => i.ownerUserId)).toEqual([USER_B]);
  });

  it("on a HULC page the open outboxes flush; with no stored user nothing is opened; it never throws", async () => {
    const flushLive = vi.fn(async () => undefined);
    const openOutbox = vi.fn();
    await finalOutboxFlush({ storage: fakeStorage({ [HULC_USER_KEY]: USER_A }), liveOutboxes: () => 2, flushLive, openOutbox });
    expect(flushLive).toHaveBeenCalledWith(3000);
    expect(openOutbox).not.toHaveBeenCalled();
    await finalOutboxFlush({ storage: fakeStorage(), liveOutboxes: () => 0, flushLive, openOutbox });
    expect(openOutbox).not.toHaveBeenCalled();
    await expect(
      finalOutboxFlush({
        storage: fakeStorage({ [HULC_USER_KEY]: USER_A }),
        liveOutboxes: () => 0,
        openOutbox: () => {
          throw new Error("idb gone");
        },
      })
    ).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Load checks
// ---------------------------------------------------------------------------

describe("clearIfUserMismatch / the admin-wide load check", () => {
  it("another user bound: clears (user_mismatch); non-HULC data survives", async () => {
    const d = sharedDevice(USER_A);
    expect(await clearIfUserMismatch(USER_B, { storage: d.localStorage, hasData: () => true, clear: d.clear })).toBe("user_mismatch");
    expect(d.calls).toEqual([{ reason: "user_mismatch" }]);
    expect(d.localStorage.map.has(HULC_USER_KEY)).toBe(false);
    expectNonHulcSurvived(d);
  });

  it("nobody signed in: clears (no_session), whatever is bound", async () => {
    const d = sharedDevice(USER_A);
    expect(await clearIfUserMismatch(null, { storage: d.localStorage, hasData: () => true, clear: d.clear })).toBe("no_session");
    expect(d.calls).toEqual([{ reason: "no_session" }]);
  });

  it("the same user, nothing bound, or no HULC data: nothing is cleared", async () => {
    const same = sharedDevice(USER_A);
    expect(await clearIfUserMismatch(USER_A, { storage: same.localStorage, hasData: () => true, clear: same.clear })).toBe("same");
    const unbound = sharedDevice(null);
    expect(await clearIfUserMismatch(USER_A, { storage: unbound.localStorage, hasData: () => true, clear: unbound.clear })).toBe("unbound");
    const none = sharedDevice(null);
    expect(await clearIfUserMismatch(null, { storage: none.localStorage, hasData: () => false, clear: none.clear })).toBe("no_data");
    expect([...same.calls, ...unbound.calls, ...none.calls]).toEqual([]);
  });

  it("HulcSignOutWatch on load: a session for someone else clears", async () => {
    const d = sharedDevice(USER_A);
    const auth = fakeSession(USER_B);
    mount(<HulcSignOutWatch storage={d.localStorage} indexedDB={d.indexedDB} liveOutboxes={() => 0} clear={d.clear} submit={vi.fn()} auth={auth} />);
    await settle();
    expect(await lastHulcLoadCheck()).toBe("user_mismatch");
    expect(d.calls).toEqual([{ reason: "user_mismatch" }]);
    expectNonHulcSurvived(d);
  });

  it("HulcSignOutWatch on load: no session at all clears", async () => {
    const d = sharedDevice(USER_A);
    mount(<HulcSignOutWatch storage={d.localStorage} indexedDB={d.indexedDB} liveOutboxes={() => 0} clear={d.clear} submit={vi.fn()} auth={fakeSession(null)} />);
    await settle();
    expect(await lastHulcLoadCheck()).toBe("no_session");
    expect(d.calls).toEqual([{ reason: "no_session" }]);
  });

  it("HulcSignOutWatch on load: the same user clears nothing; no HULC data clears nothing", async () => {
    const d = sharedDevice(USER_A);
    mount(<HulcSignOutWatch storage={d.localStorage} indexedDB={d.indexedDB} liveOutboxes={() => 0} clear={d.clear} submit={vi.fn()} auth={fakeSession(USER_A)} />);
    await settle();
    expect(await lastHulcLoadCheck()).toBe("same");
    act(() => roots.pop()!.unmount());

    const empty = sharedDevice(null);
    const idb = fakeIdb(["ffsa-store"]);
    mount(<HulcSignOutWatch storage={empty.localStorage} indexedDB={idb} liveOutboxes={() => 0} clear={empty.clear} submit={vi.fn()} auth={fakeSession(null)} />);
    await settle();
    expect(await lastHulcLoadCheck()).toBe("no_data");
    expect([...d.calls, ...empty.calls]).toEqual([]);
  });

  it("a session read that fails clears nothing (never wipe a signed-in user's queue on a guess)", async () => {
    const d = sharedDevice(USER_A);
    expect(await checkHulcSessionOnLoad({ auth: fakeSession(null, new Error("lock")), storage: d.localStorage, hasData: () => true, clear: d.clear })).toBe("unknown");
    const throwing = { getSession: async () => Promise.reject(new Error("no client")) } as unknown as SessionReaderLike;
    expect(await checkHulcSessionOnLoad({ auth: throwing, storage: d.localStorage, hasData: () => true, clear: d.clear })).toBe("unknown");
    expect(d.calls).toEqual([]);
  });

  it("on a HULC page the session guard owns the load check (the server's user id), so the watcher stands aside", async () => {
    const d = sharedDevice(USER_A);
    const unmark = markSessionGuardMounted();
    try {
      expect(await checkHulcSessionOnLoad({ auth: fakeSession(USER_B), storage: d.localStorage, hasData: () => true, clear: d.clear })).toBe("guarded");
      expect(d.calls).toEqual([]);
    } finally {
      unmark();
    }
    // Rendered together, the guard (with the server's id) still rebinds a mismatch, once.
    const both = sharedDevice(USER_A);
    mount(
      <>
        <HulcSignOutWatch storage={both.localStorage} indexedDB={both.indexedDB} liveOutboxes={() => 0} clear={both.clear} submit={vi.fn()} auth={fakeSession(USER_B)} />
        <HulcSessionGuard userId={USER_B} canUseHulcFollowUp auth={null} storage={both.localStorage} clear={both.clear} />
      </>
    );
    await settle();
    expect(await lastHulcLoadCheck()).toBe("guarded");
    expect(both.calls).toEqual([{ reason: "user_mismatch" }]);
    expect(both.localStorage.map.get(HULC_USER_KEY)).toBe(USER_B);
  });
});

// ---------------------------------------------------------------------------
// The public connect card
// ---------------------------------------------------------------------------

describe("the connect card page", () => {
  it("a host's data on the phone: clears the user-bound data but KEEPS the card's public queue", async () => {
    const d = sharedDevice(USER_A);
    expect(await clearHostDataOnCard({ storage: d.localStorage, clear: d.clear })).toBe(true);
    expect(d.calls).toEqual([{ reason: "public_page", scope: "user" }]);
    expect(d.localStorage.map.has(HULC_USER_KEY)).toBe(false);
    expect(d.indexedDB.live.has("hulc-host-outbox")).toBe(false);
    expect(d.caches.live.has("hulc-static-v3")).toBe(false);
    expect(d.indexedDB.live.has("hulc-card-outbox")).toBe(true);
    expect(d.indexedDB.deleted).not.toContain("hulc-card-outbox");
    expectNonHulcSurvived(d);
  });

  it("no host data: nothing is cleared (an attendee's queued card is left alone)", async () => {
    const d = sharedDevice(null);
    expect(await clearHostDataOnCard({ storage: d.localStorage, clear: d.clear })).toBe(false);
    expect(d.calls).toEqual([]);
    expect(d.indexedDB.live.has("hulc-card-outbox")).toBe(true);
  });

  it("HulcCardDeviceCheck runs it on mount and renders nothing; the card page mounts it", async () => {
    const d = sharedDevice(USER_A);
    const { el } = mount(<HulcCardDeviceCheck storage={d.localStorage} clear={d.clear} />);
    await settle();
    expect(el.innerHTML).toBe("");
    expect(d.calls).toEqual([{ reason: "public_page", scope: "user" }]);
    const page = readFileSync(join(process.cwd(), "src/app/connect/hulc/[token]/page.tsx"), "utf8");
    expect(page).toContain("<HulcCardDeviceCheck />");
  });
});
