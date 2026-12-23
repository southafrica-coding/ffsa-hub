import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signPrefsToken, verifyPrefsToken } from "./unsubscribe";

const SECRET = "test-secret-not-real";

function b64url(buf: Buffer) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/** Mint a token the way the pre-0B code did, with an explicit exp. */
function legacyToken(payload: object, secret = SECRET) {
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(crypto.createHmac("sha256", secret).update(body).digest());
  return `${body}.${sig}`;
}

beforeEach(() => vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", SECRET));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("prefs/unsubscribe tokens never expire", () => {
  it("round-trips contact and campaign", () => {
    const v = verifyPrefsToken(signPrefsToken("c-1", "cmp-1"));
    expect(v).toEqual({ valid: true, contactId: "c-1", campaignId: "cmp-1" });
  });

  it("a new token carries no exp", () => {
    const [body] = signPrefsToken("c-1", null).split(".");
    const payload = JSON.parse(Buffer.from(body, "base64").toString("utf8"));
    expect(payload.exp).toBeUndefined();
    expect(payload.c).toBe("c-1");
  });

  it("a token is still valid 90 days and 10 years later", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const t = signPrefsToken("c-1", "cmp-1");
    vi.setSystemTime(new Date("2026-04-01T00:00:00Z"));
    expect(verifyPrefsToken(t).valid).toBe(true);
    vi.setSystemTime(new Date("2036-01-01T00:00:00Z"));
    expect(verifyPrefsToken(t).valid).toBe(true);
  });

  it("an old 30-day token whose exp has long passed still verifies", () => {
    const t = legacyToken({ c: "c-old", cmp: "cmp-old", exp: Math.floor(Date.now() / 1000) - 90 * 86400 });
    expect(verifyPrefsToken(t)).toEqual({ valid: true, contactId: "c-old", campaignId: "cmp-old" });
  });

  it("rejects a tampered payload", () => {
    const t = signPrefsToken("c-1", null);
    const [, sig] = t.split(".");
    const forged = b64url(Buffer.from(JSON.stringify({ c: "c-2", cmp: null })));
    expect(verifyPrefsToken(`${forged}.${sig}`)).toMatchObject({ valid: false, reason: "bad signature" });
  });

  it("rejects a token signed with another secret", () => {
    expect(verifyPrefsToken(legacyToken({ c: "c-1", cmp: null }, "other")).valid).toBe(false);
  });

  it("rejects malformed tokens and payloads without a contact", () => {
    expect(verifyPrefsToken("").valid).toBe(false);
    expect(verifyPrefsToken("a.b.c").valid).toBe(false);
    expect(verifyPrefsToken(legacyToken({ cmp: null }))).toMatchObject({ valid: false, reason: "bad payload" });
  });
});
