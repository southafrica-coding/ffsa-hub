import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Sunday feedback invite tokens. Raw tokens are 32 random bytes as unpadded
 * base64url (43 characters, 256 bits; minted in server/token.ts). Only the
 * SHA-256 hex is stored (472's token_hash) and looked up; the raw token is
 * never stored or logged.
 */

/** SHA-256 hex, matching 472's token_hash CHECK `^[0-9a-f]{64}$`. */
export const SUNDAY_FEEDBACK_TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/;

/** The only raw token shape the routes accept (32 bytes, base64url, no padding). */
export const SUNDAY_FEEDBACK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashSundayFeedbackToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function tokenLooksValid(raw: unknown): raw is string {
  return typeof raw === "string" && SUNDAY_FEEDBACK_TOKEN_PATTERN.test(raw);
}

export function tokenHashLooksValid(hash: string): boolean {
  return SUNDAY_FEEDBACK_TOKEN_HASH_PATTERN.test(hash);
}

export function tokenHashesMatch(computed: string, stored: string): boolean {
  if (!tokenHashLooksValid(computed) || !tokenHashLooksValid(stored)) return false;
  return timingSafeEqual(Buffer.from(computed, "utf8"), Buffer.from(stored, "utf8"));
}
