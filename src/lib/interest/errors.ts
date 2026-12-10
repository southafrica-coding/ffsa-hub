/**
 * Error mapping for interest pages. Server error TEXT is never shown: every
 * failure becomes a kind (from the status and the contract's machine code,
 * InterestAdminErrorCode / InterestSubmitErrorCode in contracts.ts) and the UI
 * picks its own plain sentence for that kind. fieldErrors are read by KEY
 * only; their message text is dropped.
 */
import type { InterestFieldErrors, InterestFieldKey } from "./types";

export type InterestErrorKind =
  | "unavailable" // route not deployed yet, or the server says "unavailable"
  | "preview_disabled" // 403 preview_writes_disabled: previews never write
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "closed"
  | "already_signed_up"
  | "conflict" // e.g. slug already taken
  | "validation"
  | "too_large"
  | "rate_limited"
  | "network"
  | "server";

export type InterestError = {
  kind: InterestErrorKind;
  /** Machine code from the body when there was one (never shown). */
  code: string | null;
  status: number;
  /** Per-field problems, already turned into our own copy. */
  fields?: InterestFieldErrors;
  /** Seconds, from a 429's retryAfter or Retry-After header. */
  retryAfter?: number;
};

const CODE_KIND: Record<string, InterestErrorKind> = {
  preview_writes_disabled: "preview_disabled",
  unauthenticated: "unauthorized",
  not_enabled: "unavailable",
  not_available: "unavailable",
  unavailable: "unavailable",
  not_found: "not_found",
  page_not_found: "not_found",
  closed: "closed",
  page_closed: "closed",
  already_signed_up: "already_signed_up",
  duplicate: "already_signed_up",
  slug_taken: "conflict",
  conflict: "conflict",
  invalid: "validation",
  validation: "validation",
  validation_failed: "validation",
  invalid_input: "validation",
  rate_limited: "rate_limited",
  too_many_requests: "rate_limited",
  forbidden: "forbidden",
  unauthorized: "unauthorized",
  not_authenticated: "unauthorized",
  too_large: "too_large",
  file_too_large: "too_large",
};

/** Our own copy per field. The server's fieldErrors text is never shown. */
const FIELD_COPY: Record<string, string> = {
  first_name: "Please add your first name.",
  last_name: "Please check your last name.",
  email: "Please check your email address. It should look like name@example.com.",
  phone: "Please check your phone number.",
};
const ANSWER_COPY = "Please check this answer.";

/** Contract field keys (firstName, answers.<id>) to the form's keys. */
const SERVER_FIELD_KEYS: Record<string, InterestFieldKey> = {
  firstName: "first_name",
  lastName: "last_name",
  email: "email",
  phone: "phone",
};

function pickCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.error === "string") return b.error;
  if (typeof b.code === "string") return b.code;
  return null;
}

function pickFields(body: unknown): InterestFieldErrors | undefined {
  if (!body || typeof body !== "object") return undefined;
  const raw = (body as Record<string, unknown>).fieldErrors;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: InterestFieldErrors = {};
  for (const k of Object.keys(raw as Record<string, unknown>)) {
    if (k.startsWith("answers.") && k.length > 8) out[`q:${k.slice(8)}`] = ANSWER_COPY;
    else if (SERVER_FIELD_KEYS[k]) out[SERVER_FIELD_KEYS[k]] = FIELD_COPY[SERVER_FIELD_KEYS[k]];
  }
  return Object.keys(out).length ? out : undefined;
}

function pickRetryAfter(body: unknown, header: string | null): number | undefined {
  const v = body && typeof body === "object" ? (body as Record<string, unknown>).retryAfter : undefined;
  const n = typeof v === "number" ? v : header ? Number(header) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : undefined;
}

/** Map an HTTP status and parsed JSON body (or null) to an InterestError. */
export function toInterestError(status: number, body: unknown, retryAfterHeader: string | null = null): InterestError {
  const code = pickCode(body);
  const fields = pickFields(body);
  const retryAfter = status === 429 ? pickRetryAfter(body, retryAfterHeader) : undefined;
  const byCode = code ? CODE_KIND[code] : undefined;
  let kind: InterestErrorKind;
  if (byCode) kind = byCode;
  else if (status === 0) kind = "network";
  else if (status === 401) kind = "unauthorized";
  else if (status === 403) kind = "forbidden";
  // A 404/405/501 with no code we know means the route isn't there yet.
  else if (status === 404 || status === 405 || status === 501) kind = "unavailable";
  else if (status === 409) kind = "conflict";
  else if (status === 410) kind = "closed";
  else if (status === 413) kind = "too_large";
  else if (status === 400 || status === 422) kind = "validation";
  else if (status === 429) kind = "rate_limited";
  else kind = "server";
  return { kind, code, status, ...(fields ? { fields } : {}), ...(retryAfter ? { retryAfter } : {}) };
}

/** Where the message shows, so the same kind can read right in each place. */
export type ErrorContext = "public_submit" | "staff_load" | "staff_save" | "cover_upload" | "message_people";

export function interestErrorCopy(err: InterestError, ctx: ErrorContext): string {
  switch (err.kind) {
    case "network":
      return "We couldn't reach the Hub. Check your connection and try again.";
    case "preview_disabled":
      return ctx === "public_submit"
        ? "Sign-ups are turned off on this preview. Nothing was saved."
        : "Changes are turned off on this preview. Nothing was saved.";
    case "rate_limited":
      return ctx === "public_submit"
        ? `That was a lot of tries in a short time. Please wait ${waitCopy(err.retryAfter)} and try again.`
        : "Too many requests in a short time. Wait a minute and try again.";
    case "unavailable":
      return ctx === "public_submit"
        ? "Something went wrong on our side. Your details weren't saved. Please try again later."
        : ctx === "cover_upload"
          ? "Cover upload isn't available yet. You can save the page without a cover and add one later."
          : "Interest pages aren't available yet. This part of the Hub is still being switched on.";
    case "unauthorized":
      return "Your session has ended. Sign in again and try once more.";
    case "forbidden":
      return ctx === "message_people"
        ? "You can't create emails. Ask a communications manager."
        : "You don't have permission to do that. Ask a communications manager.";
    case "not_found":
      return ctx === "public_submit" ? "This sign-up page isn't available any more." : "We couldn't find that page. It may have been deleted.";
    case "closed":
      return "Sign-ups for this page are closed.";
    case "already_signed_up":
      return "You're already signed up.";
    case "conflict":
      return ctx === "staff_save" ? "That link is already used by another page. Change the link and try again." : "That already exists. Try a different name.";
    case "validation":
      return ctx === "public_submit" ? "Please check the highlighted fields." : ctx === "cover_upload" ? "That file isn't an image we can use. Try a JPG or PNG." : "Some details need fixing. Check the highlighted fields.";
    case "too_large":
      return "That image is too big. Try one under 5 MB.";
    default:
      return ctx === "public_submit"
        ? "Something went wrong on our side. Your details weren't saved. Please try again."
        : "Something went wrong on our side. Nothing was changed. Try again.";
  }
}

function waitCopy(seconds: number | undefined): string {
  if (!seconds || seconds <= 60) return "a minute";
  const m = Math.ceil(seconds / 60);
  return m >= 60 ? "an hour" : `${m} minutes`;
}
