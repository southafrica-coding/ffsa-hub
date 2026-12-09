// Error codes for "Resend acceptance email" (POST /api/admin/resend-acceptance).
// No server imports, so the review screen and the route share one list.
// The route answers `{ error: code }` only (plus `retryAfterSeconds` for
// `recently_sent`); the screen maps each code to its own copy.

export const RESEND_ACCEPTANCE_COOLDOWN_MINUTES = 10;

export const RESEND_ACCEPTANCE_STATUS = {
  unauthenticated: 401,
  forbidden: 403,
  invalid_request: 400,
  not_found: 404,
  not_accepted: 409,
  no_email: 409,
  email_suppressed: 409,
  recently_sent: 429,
  send_failed: 502,
  server_error: 500,
} as const;

export type ResendAcceptanceErrorCode = keyof typeof RESEND_ACCEPTANCE_STATUS;

export function isResendAcceptanceErrorCode(value: unknown): value is ResendAcceptanceErrorCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(RESEND_ACCEPTANCE_STATUS, value);
}

/** "in 7 minutes" / "in under a minute", rounded up so the wait is never understated. */
export function waitPhrase(retryAfterSeconds: number | null | undefined): string {
  const seconds = Number.isFinite(retryAfterSeconds) ? Math.max(0, Number(retryAfterSeconds)) : RESEND_ACCEPTANCE_COOLDOWN_MINUTES * 60;
  if (seconds <= 60) return "in under a minute";
  const minutes = Math.ceil(seconds / 60);
  return `in ${minutes} minutes`;
}

/** Plain copy for a toast. Never shows server text. */
export function resendAcceptanceErrorMessage(code: unknown, retryAfterSeconds?: number | null): string {
  switch (code) {
    case "recently_sent":
      return `An acceptance email went to this applicant a few minutes ago. You can send it again ${waitPhrase(retryAfterSeconds)}.`;
    case "not_accepted":
      return "Only accepted applications can be sent an acceptance email.";
    case "no_email":
      return "There is no email address on file for this applicant, so nothing was sent.";
    case "email_suppressed":
      return "This address is on the suppression list (an earlier bounce or spam complaint), so nothing was sent. Check the address with the applicant.";
    case "send_failed":
      return "The email could not be sent. Try again in a few minutes.";
    case "forbidden":
      return "You don't have permission to resend acceptance emails for this school.";
    case "unauthenticated":
      return "Your session has ended. Sign in again and retry.";
    case "not_found":
      return "That application could not be found. Refresh the page and try again.";
    case "invalid_request":
      return "That request wasn't valid. Refresh the page and try again.";
    default:
      return "That didn't work. Try again.";
  }
}
