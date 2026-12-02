import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowedTurnstileHostnames, verifyTurnstile } from "./turnstile";

const fetchMock = vi.fn();
const answer = (body: Record<string, unknown>) => ({ ok: true, status: 200, json: async () => body });

beforeEach(() => {
  vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "ts-secret");
  vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", "hub.test");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("verifyTurnstile: hostname and action (C2 nit)", () => {
  it("accepts a token for our action on our hostname", async () => {
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "hub.test" }));
    expect(await verifyTurnstile("t", "1.2.3.4")).toBe("ok");
  });

  it("refuses success:true for another widget action, or none", async () => {
    for (const action of ["login", "", undefined, null, "HULC-CONNECT"]) {
      fetchMock.mockResolvedValueOnce(answer({ success: true, action, hostname: "hub.test" }));
      expect(await verifyTurnstile("t", null)).toBe("rejected");
    }
  });

  it("refuses a token issued for another hostname, or one with no hostname", async () => {
    for (const hostname of ["evil.example", "", undefined, 5]) {
      fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname }));
      expect(await verifyTurnstile("t", null)).toBe("rejected");
    }
    // case-insensitive match
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "HUB.test" }));
    expect(await verifyTurnstile("t", null)).toBe("ok");
  });

  it("the list is required: exact hostnames, trimmed and lower-cased; unset or empty is unavailable with no fetch and NO fallback to the request Host", async () => {
    vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", " Hub.FFSA.test , hub-preview.test ");
    expect(allowedTurnstileHostnames()).toEqual(["hub.ffsa.test", "hub-preview.test"]);
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "hub-preview.test" }));
    expect(await verifyTurnstile("t", null)).toBe("ok");
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "other.test" }));
    expect(await verifyTurnstile("t", null)).toBe("rejected");
    for (const value of ["", " , "]) {
      vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", value);
      expect(allowedTurnstileHostnames()).toEqual([]);
      expect(await verifyTurnstile("t", null)).toBe("unavailable");
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // a wildcard is not a wildcard
    vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", "*");
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "anything.test" }));
    expect(await verifyTurnstile("t", null)).toBe("rejected");
  });

  it("success:false is rejected; no secret is unavailable without a fetch", async () => {
    fetchMock.mockResolvedValueOnce(answer({ success: false, action: "hulc-connect", hostname: "hub.test" }));
    expect(await verifyTurnstile("t", null)).toBe("rejected");
    vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", " ");
    expect(await verifyTurnstile("t", null)).toBe("unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
