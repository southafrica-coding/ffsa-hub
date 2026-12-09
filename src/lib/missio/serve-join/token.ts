import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  AVAILABILITY_TOKEN_HASH_PATTERN,
  AVAILABILITY_TOKEN_PATTERN,
  AVAILABILITY_TOKEN_SECRET_MIN_LENGTH,
  AVAILABILITY_TOKEN_SECRET_PLACEHOLDER,
  hashAvailabilityToken,
} from "@/lib/missio/availability/token";

/** 43-char unpadded base64url, same shape as availability tokens. */
export const JOIN_TOKEN_PATTERN = AVAILABILITY_TOKEN_PATTERN;
export const JOIN_TOKEN_HASH_PATTERN = AVAILABILITY_TOKEN_HASH_PATTERN;

export const JOIN_TOKEN_SECRET_ENV = "MISSIO_SERVE_JOIN_TOKEN_SECRET";
const FALLBACK_SECRET_ENV = "MISSIO_AVAILABILITY_TOKEN_SECRET";

export class JoinTokenSecretError extends Error {
  constructor() {
    super(
      `${JOIN_TOKEN_SECRET_ENV} (or ${FALLBACK_SECRET_ENV}) is missing, shorter than ${AVAILABILITY_TOKEN_SECRET_MIN_LENGTH} characters, or still the example placeholder`
    );
    this.name = "JoinTokenSecretError";
  }
}

function usableSecret(value: string | undefined): string | null {
  const secret = value?.trim() ?? "";
  if (secret.length < AVAILABILITY_TOKEN_SECRET_MIN_LENGTH || secret === AVAILABILITY_TOKEN_SECRET_PLACEHOLDER) {
    return null;
  }
  return secret;
}

export function joinTokenSecret(): string {
  const dedicated = usableSecret(process.env[JOIN_TOKEN_SECRET_ENV]);
  if (dedicated) return dedicated;
  const fallback = usableSecret(process.env[FALLBACK_SECRET_ENV]);
  if (fallback) return fallback;
  throw new JoinTokenSecretError();
}

export function newJoinNonce(): string {
  return randomBytes(32).toString("base64url");
}

export function deriveJoinToken(input: { secret: string; tokenId: string; e164: string; nonce: string }): string {
  return createHmac("sha256", input.secret)
    .update(`serve-join\n${input.tokenId}\n${input.e164}\n${input.nonce}`)
    .digest("base64url");
}

export function hashJoinToken(raw: string): string {
  return hashAvailabilityToken(raw);
}

export function issuedJoinToken(input: { secret: string; tokenId: string; e164: string; nonce?: string }): {
  raw: string;
  nonce: string;
  token_hash: string;
} {
  const nonce = input.nonce ?? newJoinNonce();
  const raw = deriveJoinToken({ ...input, nonce });
  return { raw, nonce, token_hash: hashJoinToken(raw) };
}

export function verifyJoinToken(raw: string, tokenHash: string): boolean {
  if (!JOIN_TOKEN_PATTERN.test(raw)) return false;
  if (!JOIN_TOKEN_HASH_PATTERN.test(tokenHash)) return false;
  const computed = hashJoinToken(raw);
  return timingSafeEqual(Buffer.from(computed, "utf8"), Buffer.from(tokenHash, "utf8"));
}

export function personalJoinUrl(origin: string, raw: string): string {
  return `${origin.replace(/\/$/, "")}/serve/missio/join/${raw}`;
}
