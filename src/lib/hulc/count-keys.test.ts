import { afterEach, describe, expect, it, vi } from "vitest";

const limiter = vi.hoisted(() => ({ hit: vi.fn() }));
vi.mock("@/lib/rate-limit", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/rate-limit")>()),
  getRateLimiter: () => limiter,
}));

import { HULC_COUNT_KEY_WINDOW_SECONDS, releaseCountKey, reserveCountKey } from "./count-keys";

const NIGHT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const KEY = "batch_0123456789abcdef";

afterEach(() => vi.resetAllMocks());

describe("interim count keys", () => {
  it("the first use is new; a repeat is seen; the key is scoped to user + night + kind and kept 24 h", async () => {
    limiter.hit.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false });
    expect(await reserveCountKey("u1", NIGHT, "in_room", KEY)).toBe("new");
    expect(await reserveCountKey("u1", NIGHT, "in_room", KEY)).toBe("seen");
    expect(limiter.hit).toHaveBeenCalledWith(`hulc:count:u1:${NIGHT}:in_room:${KEY}`, { limit: 1, windowSeconds: HULC_COUNT_KEY_WINDOW_SECONDS });
    await reserveCountKey("u2", NIGHT, "in_room", KEY);
    expect(limiter.hit.mock.calls[2]![0]).not.toBe(limiter.hit.mock.calls[0]![0]);
  });

  it("a limiter that throws fails open (no dedupe, the add still happens)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    limiter.hit.mockRejectedValue(new Error("down"));
    expect(await reserveCountKey("u1", NIGHT, "in_room", KEY)).toBe("new");
  });

  it("release deletes the hashed key row, and never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const eq = vi.fn(async () => ({ error: null }));
    const del = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ delete: del }));
    await releaseCountKey({ from }, "u1", NIGHT, "in_room", KEY);
    expect(from).toHaveBeenCalledWith("rate_limit_hits");
    expect(eq).toHaveBeenCalledWith("key", expect.stringMatching(/^[0-9a-f]{64}$/));
    await expect(releaseCountKey({ from: () => { throw new Error("x"); } }, "u1", NIGHT, "in_room", KEY)).resolves.toBeUndefined();
  });
});
