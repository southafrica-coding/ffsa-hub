import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { deriveJoinToken, hashJoinToken, issuedJoinToken, JOIN_TOKEN_PATTERN, personalJoinUrl, verifyJoinToken } from "./token";

const secret = "serve-join-token-secret-for-tests-32ch";

describe("serve-join tokens", () => {
  afterEach(() => {
    delete process.env.MISSIO_SERVE_JOIN_TOKEN_SECRET;
    delete process.env.MISSIO_AVAILABILITY_TOKEN_SECRET;
  });

  it("derives a 43-char token that verifies against its hash and can be rebuilt from the nonce", () => {
    const issued = issuedJoinToken({
      secret,
      tokenId: "11111111-1111-4111-8111-111111111111",
      e164: "+27823607000",
      nonce: "abc",
    });
    expect(issued.raw).toMatch(JOIN_TOKEN_PATTERN);
    expect(hashJoinToken(issued.raw)).toBe(issued.token_hash);
    expect(verifyJoinToken(issued.raw, issued.token_hash)).toBe(true);
    expect(deriveJoinToken({ secret, tokenId: "11111111-1111-4111-8111-111111111111", e164: "+27823607000", nonce: "abc" })).toBe(
      issued.raw
    );
    expect(personalJoinUrl("https://www.ffsahub.com", issued.raw)).toBe(`https://www.ffsahub.com/serve/missio/join/${issued.raw}`);
  });

  it("does not collide with a different phone or token id", () => {
    const a = issuedJoinToken({ secret, tokenId: "a", e164: "+27823607000", nonce: "n" });
    const b = issuedJoinToken({ secret, tokenId: "b", e164: "+27823607000", nonce: "n" });
    expect(a.raw).not.toBe(b.raw);
    expect(verifyJoinToken(a.raw, b.token_hash)).toBe(false);
  });
});
