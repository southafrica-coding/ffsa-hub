import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { SUNDAY_FEEDBACK_TOKEN_PATTERN, hashSundayFeedbackToken, tokenLooksValid } from "../hash";
import { SUNDAY_FEEDBACK_TOKEN_BYTES, newSundayFeedbackToken, sundayFeedbackLink } from "./token";

describe("invite tokens", () => {
  it("are 32 random bytes (256 bits ≥ 128), base64url, 43 characters", () => {
    expect(SUNDAY_FEEDBACK_TOKEN_BYTES * 8).toBeGreaterThanOrEqual(128);
    const { raw } = newSundayFeedbackToken();
    expect(raw).toMatch(SUNDAY_FEEDBACK_TOKEN_PATTERN);
    expect(Buffer.from(raw, "base64url")).toHaveLength(32);
    expect(tokenLooksValid(raw)).toBe(true);
  });

  it("come with their SHA-256 hex; only the hash is meant to be stored", () => {
    const { raw, hash } = newSundayFeedbackToken();
    expect(hash).toBe(createHash("sha256").update(raw, "utf8").digest("hex"));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashSundayFeedbackToken(raw));
    expect(hash).not.toContain(raw);
  });

  it("don't repeat", () => {
    const seen = new Set(Array.from({ length: 500 }, () => newSundayFeedbackToken().raw));
    expect(seen.size).toBe(500);
  });

  it("go into the form link", () => {
    expect(sundayFeedbackLink("abc", {})).toBe("https://www.ffsahub.com/missio/sunday-feedback/abc");
    expect(sundayFeedbackLink("abc", { NEXT_PUBLIC_APP_URL: "https://hub.test/" })).toBe("https://hub.test/missio/sunday-feedback/abc");
  });

  it("tampered or malformed tokens don't look valid", () => {
    const { raw } = newSundayFeedbackToken();
    expect(tokenLooksValid(raw + "A")).toBe(false);
    expect(tokenLooksValid(raw.slice(1))).toBe(false);
    expect(tokenLooksValid(raw.slice(1) + "=")).toBe(false);
    expect(tokenLooksValid(raw.slice(1) + "+")).toBe(false);
    expect(tokenLooksValid(null)).toBe(false);
    const flipped = raw.slice(0, -1) + (raw.endsWith("A") ? "B" : "A");
    expect(hashSundayFeedbackToken(flipped)).not.toBe(hashSundayFeedbackToken(raw));
  });
});
