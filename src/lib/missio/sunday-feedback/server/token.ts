import "server-only";
import { randomBytes } from "node:crypto";
import { hashSundayFeedbackToken } from "../hash";

/**
 * Minting invite tokens (Hub Review's rules for 472):
 *   - 32 bytes from crypto.randomBytes (256 bits), base64url, no padding
 *   - only the SHA-256 hex is stored; the raw token goes into the WhatsApp
 *     link once and is never written down or logged
 *   - a reminder rotates the token in place, so the Monday link stops
 *     working once the reminder's has gone out
 */

export const SUNDAY_FEEDBACK_TOKEN_BYTES = 32;

export function newSundayFeedbackToken(): { raw: string; hash: string } {
  const raw = randomBytes(SUNDAY_FEEDBACK_TOKEN_BYTES).toString("base64url");
  return { raw, hash: hashSundayFeedbackToken(raw) };
}

/** The public form page (/missio/sunday-feedback/[token]). */
export const SUNDAY_FEEDBACK_PAGE_PATH = "/missio/sunday-feedback";

export function sundayFeedbackSite(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return (env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.ffsahub.com").replace(/\/+$/, "");
}

export function sundayFeedbackLink(raw: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  return `${sundayFeedbackSite(env)}${SUNDAY_FEEDBACK_PAGE_PATH}/${raw}`;
}
