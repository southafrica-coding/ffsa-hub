import "server-only";
import { SERVE_PCO_INVITE_ENABLED } from "./flags";

export type PcoInviteSettings = {
  copyUrl: string | null;
  resendEnabled: boolean;
};

/** Church Center / Planning Center signup URL from env. Never invent a URL. */
export function pcoChurchCenterSignupUrl(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.PCO_CHURCH_CENTER_SIGNUP_URL?.trim() ?? "";
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Invite path for people who are not in Planning Center.
 * Copy uses PCO_CHURCH_CENTER_SIGNUP_URL when Jack has set it.
 * Resend would use the WhatsApp PCO invite (SERVE_PCO_INVITE_ENABLED), which
 * stays off — this never sends a message.
 */
export function pcoInviteSettings(env: Record<string, string | undefined> = process.env): PcoInviteSettings {
  return {
    copyUrl: pcoChurchCenterSignupUrl(env),
    resendEnabled: SERVE_PCO_INVITE_ENABLED,
  };
}
