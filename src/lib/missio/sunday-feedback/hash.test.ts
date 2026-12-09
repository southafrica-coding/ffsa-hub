import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashSundayFeedbackToken, tokenHashesMatch } from "./hash";

describe("hashSundayFeedbackToken", () => {
  it("returns a 64-character lowercase SHA-256 hex", () => {
    const hash = hashSundayFeedbackToken("sample-token");
    expect(hash).toBe(createHash("sha256").update("sample-token", "utf8").digest("hex"));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("does not treat a close hash as a match", () => {
    const hash = hashSundayFeedbackToken("a");
    const other = "0".repeat(64);
    expect(tokenHashesMatch(hash, other)).toBe(false);
    expect(tokenHashesMatch(hash, hash)).toBe(true);
  });
});
