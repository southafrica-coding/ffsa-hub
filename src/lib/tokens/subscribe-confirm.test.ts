import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signSubscribeConfirmToken, verifySubscribeConfirmToken } from "./subscribe-confirm";
import { signPrefsToken, verifyPrefsToken } from "./unsubscribe";

const claims = {
  email: "a@example.com",
  firstName: "Ann",
  lastName: "",
  slug: "ffsa-family",
  source: "qr" as const,
  sourceRef: "poster-1",
  requestedAt: 1_800_000_000,
  ip: "203.0.113.9",
  userAgent: "UA",
};

beforeEach(() => vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "test-secret-not-real"));
afterEach(() => vi.unstubAllEnvs());

describe("subscribe confirm tokens", () => {
  it("round-trips the claims", () => {
    const t = signSubscribeConfirmToken(claims);
    expect(verifySubscribeConfirmToken(t, claims.requestedAt + 60)).toEqual({ valid: true, claims });
  });

  it("does not expose the email in the token", () => {
    const t = signSubscribeConfirmToken(claims);
    expect(t).not.toContain("example");
    expect(Buffer.from(t.slice(3), "base64").toString("latin1")).not.toContain("a@example.com");
  });

  it("expires after 7 days", () => {
    const t = signSubscribeConfirmToken(claims);
    expect(verifySubscribeConfirmToken(t, claims.requestedAt + 7 * 86400 - 1).valid).toBe(true);
    expect(verifySubscribeConfirmToken(t, claims.requestedAt + 7 * 86400 + 1)).toEqual({ valid: false, reason: "expired" });
  });

  it("rejects tampering and other secrets", () => {
    const t = signSubscribeConfirmToken(claims);
    const flipped = t.slice(0, -2) + (t.endsWith("A") ? "BB" : "AA");
    expect(verifySubscribeConfirmToken(flipped, claims.requestedAt).valid).toBe(false);
    vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "another");
    expect(verifySubscribeConfirmToken(t, claims.requestedAt).valid).toBe(false);
  });

  it("is not interchangeable with a prefs token", () => {
    expect(verifySubscribeConfirmToken(signPrefsToken("c-1", null)).valid).toBe(false);
    expect(verifyPrefsToken(signSubscribeConfirmToken(claims)).valid).toBe(false);
  });
});
