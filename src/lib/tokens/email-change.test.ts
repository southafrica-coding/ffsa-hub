import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { signEmailChangeToken, verifyEmailChangeToken } from "./email-change";

describe("email-change tokens", () => {
  it("signs an iat and returns it on verify", () => {
    process.env.UNSUBSCRIBE_TOKEN_SECRET = "test-email-change-secret";
    const before = Math.floor(Date.now() / 1000);
    const token = signEmailChangeToken("u1", "New@Example.com");
    const after = Math.floor(Date.now() / 1000);
    const result = verifyEmailChangeToken(token);
    expect(result.valid).toBe(true);
    expect(result.userId).toBe("u1");
    expect(result.newEmail).toBe("new@example.com");
    expect(result.issuedAt).toBeGreaterThanOrEqual(before);
    expect(result.issuedAt).toBeLessThanOrEqual(after);
  });

  it("signs with an explicit issuedAt", () => {
    process.env.UNSUBSCRIBE_TOKEN_SECRET = "test-email-change-secret";
    const issuedAt = Math.floor(Date.now() / 1000) - 30;
    const result = verifyEmailChangeToken(signEmailChangeToken("u1", "new@example.com", issuedAt));
    expect(result).toMatchObject({ valid: true, issuedAt, userId: "u1", newEmail: "new@example.com" });
  });

  it("rejects a payload that has no iat", () => {
    process.env.UNSUBSCRIBE_TOKEN_SECRET = "test-email-change-secret";
    const payload = {
      p: "email-change",
      u: "u1",
      e: "a@b.com",
      exp: Math.floor(Date.now() / 1000) + 60,
    };
    const body = Buffer.from(JSON.stringify(payload))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const sig = crypto
      .createHmac("sha256", "test-email-change-secret")
      .update(body)
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect(verifyEmailChangeToken(`${body}.${sig}`)).toMatchObject({ valid: false, reason: "bad payload" });
  });
});
