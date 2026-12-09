import { describe, expect, it, vi } from "vitest";
import {
  RESEND_ACCEPTANCE_STATUS,
  isResendAcceptanceErrorCode,
  resendAcceptanceErrorMessage,
  waitPhrase,
} from "./resend-acceptance-codes";
import { requestResendAcceptance } from "./resend-acceptance-client";

describe("codes", () => {
  it("every code has a plain message that is not the fallback, except server_error", () => {
    const fallback = resendAcceptanceErrorMessage("totally_unknown");
    for (const code of Object.keys(RESEND_ACCEPTANCE_STATUS)) {
      const text = resendAcceptanceErrorMessage(code, 120);
      expect(text.length).toBeGreaterThan(10);
      if (code !== "server_error") expect(text).not.toBe(fallback);
    }
  });

  it("recognises only real codes", () => {
    expect(isResendAcceptanceErrorCode("recently_sent")).toBe(true);
    expect(isResendAcceptanceErrorCode("toString")).toBe(false);
    expect(isResendAcceptanceErrorCode(undefined)).toBe(false);
  });

  it("rounds the wait up and never says 0 minutes", () => {
    expect(waitPhrase(5)).toBe("in under a minute");
    expect(waitPhrase(60)).toBe("in under a minute");
    expect(waitPhrase(61)).toBe("in 2 minutes");
    expect(waitPhrase(420)).toBe("in 7 minutes");
    expect(waitPhrase(null)).toBe("in 10 minutes");
    expect(resendAcceptanceErrorMessage("recently_sent", 420)).toContain("in 7 minutes");
  });
});

describe("requestResendAcceptance", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;

  it("posts the response id and returns the address on success", async () => {
    const f = vi.fn(async () => json(200, { success: true, email: "a@b.test" }));
    expect(await requestResendAcceptance("r1", f as unknown as typeof fetch)).toEqual({ ok: true, email: "a@b.test" });
    expect(f).toHaveBeenCalledWith("/api/admin/resend-acceptance", expect.objectContaining({ method: "POST", body: JSON.stringify({ response_id: "r1" }) }));
  });

  it("returns the code and wait on a refusal", async () => {
    const f = vi.fn(async () => json(429, { error: "recently_sent", retryAfterSeconds: 300 }));
    expect(await requestResendAcceptance("r1", f as unknown as typeof fetch)).toEqual({ ok: false, code: "recently_sent", retryAfterSeconds: 300 });
  });

  it("an unknown code, a non-JSON body or a network error all become server_error", async () => {
    expect(await requestResendAcceptance("r", (async () => json(400, { error: "something odd" })) as unknown as typeof fetch)).toMatchObject({ ok: false, code: "server_error" });
    const bad = { ok: false, status: 502, json: async () => { throw new Error("html"); } } as unknown as Response;
    expect(await requestResendAcceptance("r", (async () => bad) as unknown as typeof fetch)).toMatchObject({ ok: false, code: "server_error" });
    expect(await requestResendAcceptance("r", (async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toMatchObject({ ok: false, code: "server_error" });
  });
});
