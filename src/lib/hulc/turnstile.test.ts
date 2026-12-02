import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowedTurnstileHostnames, verifyTurnstile } from "./turnstile";

const fetchMock = vi.fn();
const answer = (body: Record<string, unknown>) => ({ ok: true, status: 200, json: async () => body });

beforeEach(() => {
  vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "ts-secret");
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
    expect(await verifyTurnstile("t", "1.2.3.4", "hub.test")).toBe("ok");
  });

  it("refuses success:true for another widget action, or none", async () => {
    for (const action of ["login", "", undefined, null, "HULC-CONNECT"]) {
      fetchMock.mockResolvedValueOnce(answer({ success: true, action, hostname: "hub.test" }));
      expect(await verifyTurnstile("t", null, "hub.test")).toBe("rejected");
    }
  });

  it("refuses a token issued for another hostname, or one with no hostname, when the request host is known", async () => {
    for (const hostname of ["evil.example", "", undefined, 5]) {
      fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname }));
      expect(await verifyTurnstile("t", null, "hub.test")).toBe("rejected");
    }
    // case-insensitive match
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "HUB.test" }));
    expect(await verifyTurnstile("t", null, "hub.test")).toBe("ok");
  });

  it("HULC_TURNSTILE_HOSTNAMES overrides the request host; with neither the hostname check is skipped, the action check is not", async () => {
    vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", " Hub.FFSA.test , hub-preview.test ");
    expect(allowedTurnstileHostnames("other.test")).toEqual(["hub.ffsa.test", "hub-preview.test"]);
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "hub-preview.test" }));
    expect(await verifyTurnstile("t", null, "other.test")).toBe("ok");
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "other.test" }));
    expect(await verifyTurnstile("t", null, "other.test")).toBe("rejected");
    vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", "");
    expect(allowedTurnstileHostnames(null)).toEqual([]);
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "hulc-connect", hostname: "anything.test" }));
    expect(await verifyTurnstile("t", null, null)).toBe("ok");
    fetchMock.mockResolvedValueOnce(answer({ success: true, action: "nope", hostname: "anything.test" }));
    expect(await verifyTurnstile("t", null, null)).toBe("rejected");
  });

  it("success:false is rejected; no secret is unavailable without a fetch", async () => {
    fetchMock.mockResolvedValueOnce(answer({ success: false, action: "hulc-connect", hostname: "hub.test" }));
    expect(await verifyTurnstile("t", null, "hub.test")).toBe("rejected");
    vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", " ");
    expect(await verifyTurnstile("t", null, "hub.test")).toBe("unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
