/**
 * Error mapping for interest pages. Server error TEXT is never shown: every
 * failure becomes a kind (from the status and a machine code) and the UI
 * picks its own plain sentence for that kind.
 */
import type { InterestFieldErrors, InterestFieldKey } from "./types";

export type InterestErrorKind =
  | "unavailable" // route not deployed yet, or switched off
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
};

const CODE_KIND: Record<string, InterestErrorKind> = {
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

const FIELD_COPY: Record<string, string> = {
  required: "Please fill this in.",
  invalid: "Please check this.",
  invalid_email: "Please check your email address. It should look like name@example.com.",
  invalid_phone: "Please check your phone number, or leave it empty.",
  too_long: "That's a bit long. Please shorten it.",
  invalid_option: "Please pick one of the options.",
};

function pickCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.code === "string") return b.code;
  const err = b.error;
  if (err && typeof err === "object" && typeof (err as Record<string, unknown>).code === "string") {
    return (err as Record<string, string>).code;
  }
  return null;
}

/** Server field errors are read as CODES only; any free text becomes generic copy. */
function pickFields(body: unknown): InterestFieldErrors | undefined {
  if (!body || typeof body !== "object") return undefined;
  const b = body as Record<string, unknown>;
  const raw =
    (b.fields as unknown) ??
    (b.error && typeof b.error === "object" ? (b.error as Record<string, unknown>).fields : undefined);
  if (!raw || typeof raw !== "object") return undefined;
  const out: InterestFieldErrors = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = (k.startsWith("answers.") ? `q:${k.slice(8)}` : k) as InterestFieldKey;
    if (!["first_name", "last_name", "email", "phone"].includes(key) && !key.startsWith("q:")) continue;
    const code = typeof v === "string" ? v : typeof v === "object" && v && typeof (v as { code?: unknown }).code === "string" ? (v as { code: string }).code : "";
    out[key] = FIELD_COPY[code] ?? (key === "email" ? FIELD_COPY.invalid_email : FIELD_COPY.invalid);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Map an HTTP status and parsed JSON body (or null) to an InterestError. */
export function toInterestError(status: number, body: unknown): InterestError {
  const code = pickCode(body);
  const fields = pickFields(body);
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
  return { kind, code, status, ...(fields ? { fields } : {}) };
}

/** Where the message shows, so the same kind can read right in each place. */
export type ErrorContext = "public_submit" | "staff_load" | "staff_save" | "label_create" | "cover_upload" | "message_people";

export function interestErrorCopy(err: InterestError, ctx: ErrorContext): string {
  switch (err.kind) {
    case "network":
      return "We couldn't reach the Hub. Check your connection and try again.";
    case "rate_limited":
      return ctx === "public_submit"
        ? "That was a lot of tries in a short time. Please wait a minute and try again."
        : "Too many requests in a short time. Wait a minute and try again.";
    case "unavailable":
      return ctx === "public_submit"
        ? "Sign-ups aren't open on this page yet. Please try again later."
        : ctx === "cover_upload"
          ? "Cover upload isn't available yet. You can save the page without a cover and add one later."
          : ctx === "label_create"
            ? "Creating labels isn't available right now. Pick an existing label instead."
            : "Interest pages aren't available yet. This part of the Hub is still being switched on.";
    case "unauthorized":
      return "Your session has ended. Sign in again and try once more.";
    case "forbidden":
      return ctx === "label_create"
        ? "You can't create labels. Ask a communications manager, or pick an existing label."
        : ctx === "message_people"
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
