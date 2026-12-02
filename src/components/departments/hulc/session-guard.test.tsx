/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HulcSessionGuard } from "./session-guard";
import {
  HULC_USER_KEY,
  authEventClears,
  bindHulcUser,
  interceptSignOut,
  isSignOutForm,
  watchHulcAuth,
  type AuthLike,
} from "./session-binding";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER_A = "aaaaaaaa-0000-4000-8000-000000000001";
const USER_B = "bbbbbbbb-0000-4000-8000-000000000002";

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

type Listener = Parameters<AuthLike["onAuthStateChange"]>[0];

function fakeAuth() {
  let listener: Listener | null = null;
  const unsubscribe = vi.fn();
  const auth: AuthLike = {
    onAuthStateChange: vi.fn((cb: Listener) => {
      listener = cb;
      return { data: { subscription: { unsubscribe } } };
    }),
  };
  return {
    auth,
    unsubscribe,
    emit: (event: string, userId: string | null) => listener?.(event, userId ? { user: { id: userId } } : null),
    listening: () => listener !== null,
  };
}

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("bindHulcUser (on a HULC page load)", () => {
  it("no stored user: stores this one, clears nothing", async () => {
    const storage = memoryStorage();
    const clear = vi.fn(async () => undefined);
    expect(await bindHulcUser({ userId: USER_A, canUseHulcFollowUp: true, storage, clear })).toBe("bound");
    expect(storage.map.get(HULC_USER_KEY)).toBe(USER_A);
    expect(clear).not.toHaveBeenCalled();
  });

  it("the same user: nothing is cleared", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const clear = vi.fn(async () => undefined);
    expect(await bindHulcUser({ userId: USER_A, canUseHulcFollowUp: true, storage, clear })).toBe("same");
    expect(clear).not.toHaveBeenCalled();
  });

  it("a different user: clears (user_mismatch), then binds the new user", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const order: string[] = [];
    const clear = vi.fn(async () => {
      order.push(`clear:${storage.map.get(HULC_USER_KEY)}`);
      storage.map.delete(HULC_USER_KEY); // clearHulcData removes hulc* keys
    });
    expect(await bindHulcUser({ userId: USER_B, canUseHulcFollowUp: true, storage, clear })).toBe("rebound");
    expect(clear).toHaveBeenCalledWith({ reason: "user_mismatch" });
    expect(order).toEqual([`clear:${USER_A}`]);
    expect(storage.map.get(HULC_USER_KEY)).toBe(USER_B);
  });

  it("no HULC access any more: clears (role_lost)", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const clear = vi.fn(async () => undefined);
    expect(await bindHulcUser({ userId: USER_A, canUseHulcFollowUp: false, storage, clear })).toBe("role_lost");
    expect(clear).toHaveBeenCalledWith({ reason: "role_lost" });
  });
});

describe("auth events", () => {
  it("SIGNED_OUT clears; a session for someone else clears; the same user or no session doesn't", () => {
    expect(authEventClears("SIGNED_OUT", null, USER_A)).toBe("signed_out");
    expect(authEventClears("SIGNED_IN", { user: { id: USER_B } }, USER_A)).toBe("user_mismatch");
    expect(authEventClears("TOKEN_REFRESHED", { user: { id: USER_A } }, USER_A)).toBeNull();
    expect(authEventClears("INITIAL_SESSION", null, USER_A)).toBeNull();
    expect(authEventClears("SIGNED_IN", { user: { id: USER_B } }, null)).toBeNull();
  });

  it("watchHulcAuth: SIGNED_OUT clears; another user clears and is bound; unsubscribe stops it", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const clear = vi.fn(async () => {
      storage.map.delete(HULC_USER_KEY);
    });
    const { auth, emit, unsubscribe } = fakeAuth();
    const stop = watchHulcAuth({ auth, storage, clear });
    emit("TOKEN_REFRESHED", USER_A);
    expect(clear).not.toHaveBeenCalled();
    emit("SIGNED_OUT", null);
    await Promise.resolve();
    expect(clear).toHaveBeenLastCalledWith({ reason: "signed_out" });
    storage.setItem(HULC_USER_KEY, USER_A);
    emit("SIGNED_IN", USER_B);
    await Promise.resolve();
    await Promise.resolve();
    expect(clear).toHaveBeenLastCalledWith({ reason: "user_mismatch" });
    expect(storage.map.get(HULC_USER_KEY)).toBe(USER_B);
    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe("HulcSessionGuard", () => {
  let roots: Root[] = [];
  afterEach(() => {
    for (const root of roots) act(() => root.unmount());
    roots = [];
    document.body.innerHTML = "";
  });

  function mount(node: ReactNode) {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    roots.push(root);
    act(() => root.render(node));
    return { el, root };
  }

  it("renders nothing, binds the user, and listens to auth while mounted", async () => {
    const storage = memoryStorage();
    const clear = vi.fn(async () => undefined);
    const fake = fakeAuth();
    const { el, root } = mount(<HulcSessionGuard userId={USER_A} canUseHulcFollowUp auth={fake.auth} storage={storage} clear={clear} />);
    await settle();
    expect(el.innerHTML).toBe("");
    expect(storage.map.get(HULC_USER_KEY)).toBe(USER_A);
    expect(fake.listening()).toBe(true);
    expect(clear).not.toHaveBeenCalled();
    act(() => root.unmount());
    roots = roots.filter((r) => r !== root);
    expect(fake.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("clears on SIGNED_OUT from the auth listener", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const clear = vi.fn(async () => undefined);
    const fake = fakeAuth();
    mount(<HulcSessionGuard userId={USER_A} canUseHulcFollowUp auth={fake.auth} storage={storage} clear={clear} />);
    await settle();
    expect(clear).not.toHaveBeenCalled();
    act(() => fake.emit("SIGNED_OUT", null));
    await settle();
    expect(clear).toHaveBeenCalledWith({ reason: "signed_out" });
  });

  it("another user's leftovers on this phone are cleared at load, then the new user is bound", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const clear = vi.fn(async () => undefined);
    mount(<HulcSessionGuard userId={USER_B} canUseHulcFollowUp auth={null} storage={storage} clear={clear} />);
    await settle();
    expect(clear).toHaveBeenCalledWith({ reason: "user_mismatch" });
    expect(storage.map.get(HULC_USER_KEY)).toBe(USER_B);
  });

  it("the same user at load clears nothing", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const clear = vi.fn(async () => undefined);
    mount(<HulcSessionGuard userId={USER_A} canUseHulcFollowUp auth={null} storage={storage} clear={clear} />);
    await settle();
    expect(clear).not.toHaveBeenCalled();
  });

  it("canUseHulcFollowUp false: clears (role_lost) and doesn't listen", async () => {
    const storage = memoryStorage({ [HULC_USER_KEY]: USER_A });
    const clear = vi.fn(async () => undefined);
    const fake = fakeAuth();
    mount(<HulcSessionGuard userId={USER_A} canUseHulcFollowUp={false} auth={fake.auth} storage={storage} clear={clear} />);
    await settle();
    expect(clear).toHaveBeenCalledWith({ reason: "role_lost" });
    expect(fake.listening()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Sign-out: one last flush and clear before the Hub's sign-out form goes
// ---------------------------------------------------------------------------

/** A fake event target: no browser, listeners kept with their capture flag. */
function fakeTarget() {
  const listeners: Array<{ fn: (e: { target: unknown; preventDefault(): void }) => void; capture: boolean }> = [];
  return {
    listeners,
    addEventListener: vi.fn((_type: "submit", fn: (e: { target: unknown; preventDefault(): void }) => void, capture: boolean) => {
      listeners.push({ fn, capture });
    }),
    removeEventListener: vi.fn((_type: "submit", fn: unknown) => {
      const i = listeners.findIndex((l) => l.fn === fn);
      if (i >= 0) listeners.splice(i, 1);
    }),
    submit(target: unknown) {
      const event = { target, defaultPrevented: false, preventDefault() {
        this.defaultPrevented = true;
      } };
      for (const l of [...listeners]) l.fn(event);
      return event;
    },
  };
}

const fakeForm = (action: string | null, tagName = "FORM") => ({ tagName, getAttribute: (name: string) => (name === "action" ? action : null) });

describe("interceptSignOut", () => {
  it("knows the sign-out form by its action path, relative or absolute; nothing else", () => {
    expect(isSignOutForm(fakeForm("/auth/sign-out"))).toBe(true);
    expect(isSignOutForm(fakeForm("https://hub.example.test/auth/sign-out"))).toBe(true);
    expect(isSignOutForm(fakeForm("/auth/sign-out/"))).toBe(true);
    expect(isSignOutForm(fakeForm("/store/auth/sign-out"))).toBe(true);
    expect(isSignOutForm(fakeForm("/auth/sign-out-later"))).toBe(false);
    expect(isSignOutForm(fakeForm("/api/departments/hulk/hulc/roles"))).toBe(false);
    expect(isSignOutForm(fakeForm(null))).toBe(false);
    expect(isSignOutForm(fakeForm("/auth/sign-out", "DIV"))).toBe(false);
    expect(isSignOutForm(null)).toBe(false);
    // Relative actions resolve against the page.
    expect(isSignOutForm(fakeForm("auth/sign-out"), "https://hub.example.test/"))
      .toBe(true);
    expect(isSignOutForm(fakeForm("../auth/sign-out"), "https://hub.example.test/departments/x")).toBe(true);
    expect(isSignOutForm(fakeForm("sign-out"), "https://hub.example.test/auth/")).toBe(true);
    expect(isSignOutForm(fakeForm("sign-out"), "https://hub.example.test/store/")).toBe(false);
  });

  it("with no HULC data on the phone it doesn't touch the event at all", async () => {
    const target = fakeTarget();
    const flush = vi.fn(async () => undefined);
    const clear = vi.fn(async () => undefined);
    const submit = vi.fn();
    interceptSignOut({ target, flush, clear, submit, hasData: () => false });
    const event = target.submit(fakeForm("/auth/sign-out"));
    await settle();
    expect(event.defaultPrevented).toBe(false);
    expect(flush).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("a data check that throws counts as HULC data (it holds the form and clears)", async () => {
    const target = fakeTarget();
    const clear = vi.fn(async () => undefined);
    const submit = vi.fn();
    interceptSignOut({
      target,
      flush: async () => undefined,
      clear,
      submit,
      hasData: () => {
        throw new Error("storage blocked");
      },
    });
    const event = target.submit(fakeForm("/auth/sign-out"));
    await settle();
    expect(event.defaultPrevented).toBe(true);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("re-entry: a submit fired by the re-submit itself passes through, and the form is submitted exactly once", async () => {
    const target = fakeTarget();
    const clear = vi.fn(async () => undefined);
    let reentered: { defaultPrevented: boolean } | null = null;
    const submit = vi.fn((form: unknown) => {
      // A browser (or polyfill) that fires submit again on the re-submit.
      reentered = target.submit(form);
    });
    interceptSignOut({ target, flush: async () => undefined, clear, submit });
    const form = fakeForm("/auth/sign-out");
    target.submit(form);
    await settle();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(reentered).toEqual(expect.objectContaining({ defaultPrevented: false }));
  });

  it("listens in the capture phase; holds the form, flushes, clears (signed_out), then submits the SAME form once", async () => {
    const target = fakeTarget();
    const order: string[] = [];
    const flush = vi.fn(async () => {
      order.push("flush");
    });
    const clear = vi.fn(async () => {
      order.push("clear");
    });
    const submit = vi.fn(() => {
      order.push("submit");
    });
    const stop = interceptSignOut({ target, flush, clear, submit });
    expect(target.addEventListener).toHaveBeenCalledWith("submit", expect.any(Function), true);
    const form = fakeForm("/auth/sign-out");
    const event = target.submit(form);
    expect(event.defaultPrevented).toBe(true);
    // A second tap while it works does nothing more.
    target.submit(form);
    await settle();
    expect(order).toEqual(["flush", "clear", "submit"]);
    expect(clear).toHaveBeenCalledWith({ reason: "sign_out", scope: "all" });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(form);
    stop();
    expect(target.listeners).toHaveLength(0);
  });

  it("other forms are left alone", async () => {
    const target = fakeTarget();
    const flush = vi.fn(async () => undefined);
    const submit = vi.fn();
    interceptSignOut({ target, flush, clear: vi.fn(async () => undefined), submit });
    const event = target.submit(fakeForm("/some/other/form"));
    await settle();
    expect(event.defaultPrevented).toBe(false);
    expect(flush).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("a flush that hangs or fails never blocks sign-out: it gives up after the timeout and still clears and submits", async () => {
    vi.useFakeTimers();
    try {
      const target = fakeTarget();
      const clear = vi.fn(async () => undefined);
      const submit = vi.fn();
      interceptSignOut({ target, flush: () => new Promise(() => undefined), clear, submit, timeoutMs: 3000 });
      target.submit(fakeForm("/auth/sign-out"));
      await vi.advanceTimersByTimeAsync(2999);
      expect(submit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2);
      expect(clear).toHaveBeenCalledWith({ reason: "sign_out", scope: "all" });
      expect(submit).toHaveBeenCalledTimes(1);

      const failing = fakeTarget();
      const submit2 = vi.fn();
      interceptSignOut({
        target: failing,
        flush: async () => {
          throw new Error("offline");
        },
        clear: async () => {
          throw new Error("idb gone");
        },
        submit: submit2,
      });
      failing.submit(fakeForm("/auth/sign-out"));
      await vi.advanceTimersByTimeAsync(10);
      expect(submit2).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("HulcSessionGuard adds NO submit listener of its own (HulcSignOutWatch in the admin layout owns sign-out)", async () => {
    const add = vi.spyOn(document, "addEventListener");
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    act(() =>
      root.render(
        <HulcSessionGuard
          userId={USER_A}
          canUseHulcFollowUp
          auth={null}
          storage={memoryStorage({ [HULC_USER_KEY]: USER_A })}
          clear={vi.fn(async () => undefined)}
        />
      )
    );
    await settle();
    expect(add.mock.calls.filter(([type]) => type === "submit")).toEqual([]);
    act(() => root.unmount());
    add.mockRestore();
  });
});
