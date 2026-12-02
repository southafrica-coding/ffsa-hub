/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HulcSessionGuard } from "./session-guard";
import { HULC_USER_KEY, authEventClears, bindHulcUser, watchHulcAuth, type AuthLike } from "./session-binding";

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
