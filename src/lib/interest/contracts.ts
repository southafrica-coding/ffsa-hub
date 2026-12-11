// FFSA Hub — Communications interest sign-up pages: the API contract.
//
// Data layer: Hub Data's migration 510 and docs/contracts/comms-interest-pages.md
// (#859). This file is the HTTP contract on top of it, shared by the server
// and Hub UI. Types and constants only, so client components can import it.
//
// Product rules (Jack, 10 Dec 2026, via FFSAHUB Lead):
//   - /interest/<slug>: first name (+ optional last name), email, optional
//     phone, plus the page's own questions. No login.
//   - EVERY sign-up gets the page's label (to gauge interest), ticked or not.
//   - "Keep me updated" is OPTIONAL and only decides marketing consent for
//     this topic: keep_updated, plus a consent_events row when ticked.
//     Never FFSA News.
//   - Sign-ups count straight away. No confirmation email, no email at all.
//   - Closed pages (staff kill switch or past closes_at) reject submits.
//   - The same person twice returns "already_signed_up" with the FIRST date.
//   - ?src= is stored as the sign-up's source.

// ── form_definition (version 1), exactly the shape 510 validates ─────

export type InterestStandardField = { show: boolean; required: boolean; label?: string };

export const INTEREST_QUESTION_TYPES = [
  "text",
  "textarea",
  "single_choice",
  "multi_choice",
  "yes_no",
  "number",
  "date",
] as const;
export type InterestQuestionType = (typeof INTEREST_QUESTION_TYPES)[number];

export type InterestOption = { value: string; label: string };

export type InterestQuestion = {
  /** ^[a-z][a-z0-9_]{0,39}$, unique. The key in answers. Never change once sign-ups exist. */
  id: string;
  type: InterestQuestionType;
  label: string;
  help?: string;
  required: boolean;
  /** single_choice / multi_choice only: 2–30 options. */
  options?: InterestOption[];
};

export type InterestFormDefinition = {
  version: 1;
  fields: {
    first_name: InterestStandardField;
    last_name: InterestStandardField;
    email: InterestStandardField;
    phone: InterestStandardField;
  };
  /** Array order is display order. */
  questions: InterestQuestion[];
  wording: {
    submit_label: string;
    consent_label: string;
    consent_help?: string;
    success_message: string;
    closed_message: string;
  };
};

/** Same as migration 510's column default (the "minimal form"). */
export const DEFAULT_INTEREST_FORM_DEFINITION: InterestFormDefinition = {
  version: 1,
  fields: {
    first_name: { show: true, required: true },
    last_name: { show: true, required: false },
    email: { show: true, required: true },
    phone: { show: false, required: false },
  },
  questions: [],
  wording: {
    submit_label: "Sign me up",
    consent_label: "Keep me updated about this",
    success_message: "Thank you, we have your details.",
    closed_message: "This sign-up is closed. Thank you for your interest.",
  },
};

/** Limits (mirroring 510's checks) so the editor can enforce them too. */
export const INTEREST_LIMITS = {
  slugMin: 3,
  slugMax: 60,
  titleMax: 120,
  blurbMax: 2000,
  coverUrlMax: 2048,
  fieldLabelMax: 80,
  questionsMax: 30,
  questionLabelMax: 200,
  questionHelpMax: 300,
  optionsMin: 2,
  optionsMax: 30,
  optionLabelMax: 120,
  textAnswerMax: 2000,
  submitLabelMax: 60,
  consentLabelMax: 200,
  messageMax: 500,
  nameMax: 120,
  emailMax: 254,
  phoneMax: 40,
  srcMax: 64,
} as const;

// ── Pages ────────────────────────────────────────────────────

/** Derived from is_closed and the dates (never stored). */
export type InterestPageState = "not_open_yet" | "open" | "closed";

export type InterestPage = {
  id: string;
  slug: string;
  title: string;
  blurb: string | null;
  coverImageUrl: string | null;
  /** The topic. Every sign-up gets it; the tick's consent is scoped to it. */
  labelId: string;
  labelName: string | null;
  opensAt: string | null;
  closesAt: string | null;
  isClosed: boolean;
  formDefinition: InterestFormDefinition;
  createdAt: string;
  updatedAt: string;
};

export type InterestPageWithCounts = InterestPage & {
  state: InterestPageState;
  signupCount: number;
  /** Sign-ups who ticked "Keep me updated". */
  keepUpdatedCount: number;
};

// ── Admin API (communications staff: 401 signed out, 403 without comms access) ──
//
// GET   /api/communications/interest-pages                → 200 { pages: InterestPageWithCounts[] }
// POST  /api/communications/interest-pages                body InterestPageInput → 201 { page }
// GET   /api/communications/interest-pages/:id            → 200 { page }
// PATCH /api/communications/interest-pages/:id            body Partial<InterestPageInput> → 200 { page }
// POST  /api/communications/interest-pages/:id/close      → 200 { page }  (is_closed = true)
// POST  /api/communications/interest-pages/:id/reopen     body? { closesAt?: string | null } → 200 { page }
//        (is_closed = false; a closesAt already past is cleared unless a new future one is given)
// GET   /api/communications/interest-pages/:id/signups?limit=100&offset=0 → 200 { signups, total } (newest first)
// GET   /api/communications/interest-pages/:id/export     → text/csv, one column per question
//
// Errors: InterestAdminError.

export type InterestPageInput = {
  slug: string;
  title: string;
  blurb?: string | null;
  /** https only (upload to the public campaign-images bucket). */
  coverImageUrl?: string | null;
  /** An existing label… */
  labelId?: string;
  /** …or a new one, found or created with slug "interest-<page slug>". Defaults to the title. */
  labelName?: string;
  opensAt?: string | null;
  closesAt?: string | null;
  formDefinition?: InterestFormDefinition;
};

export type InterestAdminErrorCode =
  | "preview_writes_disabled" // 403 on admin writes from a preview deployment
  | "unauthenticated"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "slug_taken"
  | "unavailable";

export type InterestFieldErrors = Record<string, string>;

export type InterestAdminError = {
  error: InterestAdminErrorCode;
  message: string;
  fieldErrors?: InterestFieldErrors;
};

export type InterestAnswerValue = string | string[] | boolean | number | null;
export type InterestAnswers = Record<string, InterestAnswerValue>;

export type InterestSignup = {
  id: string;
  pageId: string;
  contactId: string;
  /** From the contact record (current values). */
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  answers: InterestAnswers;
  keepUpdated: boolean;
  /** The tick wording shown when they ticked (POPIA evidence). */
  consentText: string | null;
  /** The ?src= tag. */
  source: string | null;
  createdAt: string;
};

// ── Public API (no login) ─────────────────────────────────────

/** The hidden field bots fill in. Render it visually hidden and leave it empty. */
export const INTEREST_HONEYPOT_FIELD = "website";

/** Query parameter carrying the source tag (also accepted in the body). */
export const INTEREST_SRC_PARAM = "src";

/**
 * GET /api/public/interest/:slug
 *   200 PublicInterestPage            open page
 *   410 PublicInterestPageClosed      closed (kill switch or past closes_at): title + closed_message only
 *   404 { error: "not_found" }        unknown or not yet open: show "not available"
 */
export type PublicInterestPage = {
  state: "open";
  slug: string;
  title: string;
  blurb: string | null;
  coverImageUrl: string | null;
  opensAt: string | null;
  closesAt: string | null;
  formDefinition: InterestFormDefinition;
};

export type PublicInterestPageClosed = {
  state: "closed";
  title: string;
  closedMessage: string;
};

/** POST /api/public/interest/:slug[?src=<tag>], JSON body. */
export type InterestSubmitRequest = {
  firstName: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  /** Keyed by InterestQuestion.id. */
  answers?: InterestAnswers;
  /** Optional. Absent / false = no marketing consent for this topic. */
  keepUpdated?: boolean;
  /** Source tag; the ?src= query wins when both are sent. */
  src?: string | null;
  /** Honeypot (INTEREST_HONEYPOT_FIELD). Must be empty. */
  website?: string;
};

/**
 * 201 { ok, status: "signed_up", signedUpAt, keepUpdated }
 * 200 { ok, status: "already_signed_up", signedUpAt: FIRST sign-up, keepUpdated }
 */
export type InterestSubmitSuccess = {
  ok: true;
  status: "signed_up" | "already_signed_up";
  signedUpAt: string;
  keepUpdated: boolean;
};

/**
 * 400 invalid      fieldErrors keyed "firstName" | "lastName" | "email" | "phone" | "answers.<id>"
 * 404 not_found    unknown or not yet open
 * 410 closed       message = the page's closed_message
 * 429 rate_limited Retry-After header + retryAfter seconds
 * 500 unavailable
 */
export type InterestSubmitErrorCode =
  | "invalid"
  | "not_found"
  | "closed"
  | "rate_limited"
  | "preview_writes_disabled" // 403: preview deployments share the prod DB and never write
  | "unavailable";

export type InterestSubmitError = {
  ok: false;
  error: InterestSubmitErrorCode;
  message: string;
  fieldErrors?: InterestFieldErrors;
  retryAfter?: number;
};

export type InterestSubmitResponse = InterestSubmitSuccess | InterestSubmitError;
