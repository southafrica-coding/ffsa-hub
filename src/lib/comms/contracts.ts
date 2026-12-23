// FFSA Hub — Comms contracts (stream 0B on-ramps).
//
// The request and response shapes for the public mailing-list on-ramps, and
// the consent vocabulary they write. Hub UI builds against these types; the
// routes and helpers in src/lib/comms/onramp.ts and src/app/api/public/onramp
// implement them. Keep this file free of server-only imports so client
// components can import it.
//
// Consent columns on public.contacts come from Hub Data stream 0C — draft
// PR #856, migration 502 (not on main yet). The unions below mirror 502's
// CHECK constraints exactly, in the same order — there are no
// Postgres enums — so a value the database would refuse cannot type-check.

// ── Consent vocabulary (contacts.consent_*, migration 0C) ───────────────────

/** contacts.consent_basis — CHECK (consent_basis IN (...)). */
export const CONSENT_BASES = [
  "consent",
  "existing_relationship",
  "legacy_unverified",
] as const;
export type ConsentBasis = (typeof CONSENT_BASES)[number];

/** contacts.consent_source — CHECK (consent_source IN (...)). */
export const CONSENT_SOURCES = [
  "qr",
  "share_link",
  "event_checkin",
  "form_opt_in",
  "ticket_purchase",
  "school_application",
  "donation",
  "import",
  "admin",
  "api",
] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

/**
 * The consent evidence written onto a contact. 0C also requires
 * `consent_source IS NULL OR consent_basis IS NOT NULL`, which this shape
 * enforces by making both present together.
 */
export type ContactConsentFields = {
  consent_basis: ConsentBasis;
  consent_source: ConsentSource;
  /** ISO-8601 timestamp (timestamptz). For an on-ramp: the confirm time. */
  consent_at: string;
};

// ── Public on-ramps ─────────────────────────────────────────────────────────

/** The only sources the public on-ramp accepts. A subset of ConsentSource. */
export const ONRAMP_SOURCES = [
  "qr",
  "share_link",
  "event_checkin",
  "form_opt_in",
] as const satisfies readonly ConsentSource[];
export type OnrampSource = (typeof ONRAMP_SOURCES)[number];

export function isOnrampSource(v: unknown): v is OnrampSource {
  return typeof v === "string" && (ONRAMP_SOURCES as readonly string[]).includes(v);
}

/**
 * The honeypot field name. Render it as a visually hidden text input
 * (not type="hidden" — bots skip those) with tabIndex={-1} and
 * autoComplete="off". People leave it empty; a filled value is a bot, and the
 * API answers it exactly like a real sign-up while doing nothing.
 */
export const ONRAMP_HONEYPOT_FIELD = "website" as const;

/**
 * POST /api/public/onramp/subscribe — public, no auth.
 *
 * Double opt-in: this call only validates and sends a confirmation email.
 * Nothing is written to contacts until the person clicks the link.
 */
export type OnrampSubscribeRequest = {
  /** A label with public_subscribe = true (migration 196), e.g. "ffsa-family". */
  slug: string;
  email: string;
  firstName: string;
  lastName?: string;
  source: OnrampSource;
  /**
   * Optional free-text pointer to where the sign-up happened: a QR code id,
   * an event id, a form id. Max 120 chars. Recorded as evidence only.
   */
  sourceRef?: string;
  /**
   * Must be literally true: the person ticked "keep me updated" / pressed
   * the sign-up button themselves. Never pre-tick it.
   */
  consent: true;
  /** Honeypot. Leave empty. See ONRAMP_HONEYPOT_FIELD. */
  website?: string;
};

export type OnrampFieldError =
  | "slug"
  | "email"
  | "firstName"
  | "source"
  | "consent";

/**
 * 202 for every accepted request — including honeypot hits and addresses that
 * are already subscribed — so the response never reveals whether an address
 * is on a list.
 */
export type OnrampSubscribeAccepted = {
  ok: true;
  status: "pending_confirmation";
  /** The list's display name, for "Check your inbox to join <label>". */
  label: string | null;
};

export type OnrampSubscribeError = {
  ok: false;
  /** 400 invalid, 404 list closed/unknown, 429 rate limited, 500 send failed. */
  error: "invalid" | "list_unavailable" | "rate_limited" | "unavailable";
  /** Human-readable, safe to show. */
  message: string;
  field?: OnrampFieldError;
  /** Seconds, on 429 only (also sent as the Retry-After header). */
  retryAfter?: number;
};

export type OnrampSubscribeResponse = OnrampSubscribeAccepted | OnrampSubscribeError;

/**
 * Confirm the double opt-in. Two steps, because a link in an email is opened
 * by mail scanners (Outlook SafeLinks, Mimecast, Gmail …) as well as by
 * people, and a scanner must never be able to subscribe anyone:
 *
 *   1. GET /api/public/onramp/confirm?token=…  — the link in the email. It
 *      NEVER writes. It only checks the token (no database) and answers
 *      303 → OnrampConfirmRedirect (below), a page for Hub UI to build.
 *   2. POST /api/public/onramp/confirm  body OnrampConfirmRequest — the real
 *      confirm, sent by that page when the person presses its button.
 *      Returns OnrampConfirmResponse. Idempotent: confirming twice is
 *      "confirmed" both times.
 */
export type OnrampConfirmRequest = { token: string };

/** Query-string names on the page the GET redirects to. */
export const ONRAMP_CONFIRM_QUERY = { state: "confirm", token: "token" } as const;

/**
 * What the GET redirect says, as /subscribe/<slug>?confirm=<state>[&token=…]:
 *   "ready"   token looks valid and unexpired; `token` is in the URL. Show
 *             a "Yes, keep me updated" button that POSTs it. Do NOT confirm
 *             on page load.
 *   "expired" the 7-day link has lapsed; offer the sign-up form again.
 *   "invalid" malformed or tampered link; offer the sign-up form again.
 * `slug` is the list's slug for "ready"; it is the main list's otherwise.
 * The redirect carries Referrer-Policy: no-referrer; the page should too,
 * since the token is in its URL.
 */
export type OnrampConfirmRedirectState = "ready" | "expired" | "invalid";

/** What the confirm POST can answer, for the page to show. */
export type OnrampConfirmStatus =
  | "confirmed"
  | "expired"
  | "invalid"
  | "list_unavailable"
  | "error";

export type OnrampConfirmResponse =
  | { ok: true; status: "confirmed"; label: string; slug: string }
  | { ok: false; status: Exclude<OnrampConfirmStatus, "confirmed">; message: string };

/** How long a confirmation link stays valid. */
export const ONRAMP_CONFIRM_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Input for optInFromPublicForm() (src/lib/comms/onramp.ts), the server-side
 * helper an existing public form calls after its own save when the person
 * ticked "keep me updated". Unticked (keepMeUpdated false) is a no-op.
 */
export type PublicFormOptInInput = {
  keepMeUpdated: boolean;
  email: string;
  firstName: string;
  lastName?: string;
  /** Defaults to the main list (MAIN_LIST_SLUG). */
  slug?: string;
  /** Defaults to "form_opt_in". */
  source?: OnrampSource;
  /** e.g. "form:<formId>" or "event:<eventId>". */
  sourceRef?: string;
};

export type PublicFormOptInResult =
  | { status: "skipped" }
  | { status: "pending_confirmation" }
  | { status: "failed"; error: OnrampSubscribeError["error"] };

/** The main mailing list's label slug (migration 196 opened it up). */
export const MAIN_LIST_SLUG = "ffsa-family" as const;

// ── One-click unsubscribe (RFC 8058) ────────────────────────────────────────

/**
 * POST /api/unsubscribe/one-click?token=<prefs token>
 * Body: application/x-www-form-urlencoded `List-Unsubscribe=One-Click`
 * (what Gmail and Yahoo send). No cookies, no auth. Always 200 for a valid
 * token, idempotent. 400 for a missing/tampered token.
 */
export type OneClickUnsubscribeResponse =
  | { ok: true; scope: "all" }
  | { ok: false; error: "invalid_token" };
