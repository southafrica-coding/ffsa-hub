// FFSA Hub — Communications interest sign-up pages: the API contract.
//
// Shared by the server (src/app/api/communications/interest-pages/**,
// src/app/api/public/interest/**) and Hub UI's pages. Types only plus a few
// constants, so it is safe to import from client components.
//
// Decided by Jack (10 Dec 2026, via FFSAHUB Lead):
//   - Public page at /interest/<slug>: name, email, optional phone, plus the
//     page's own questions. No login.
//   - "Keep me updated" is OPTIONAL. Unticked = the sign-up is saved with no
//     marketing consent for this topic. Ticked = consent for THIS topic
//     (the page's label) only, never FFSA News.
//   - Sign-ups count straight away. No confirmation email, no email at all.
//   - A closed page (past closes_at, or closed by staff) rejects submits.
//   - The same email twice returns "already_signed_up" with the FIRST date.
//   - ?src= is recorded as the sign-up's source tag.

// ── Form definition (stored as JSON on the page) ─────────────

/** Question types a page can ask beyond name / email / phone. */
export const INTEREST_QUESTION_TYPES = [
  "short_text",
  "long_text",
  "single_choice",
  "multi_choice",
  "checkbox",
  "number",
  "date",
] as const;
export type InterestQuestionType = (typeof INTEREST_QUESTION_TYPES)[number];

export type InterestQuestion = {
  /** Stable key, [a-z0-9_-], unique within the page. Answers are keyed by it. */
  id: string;
  type: InterestQuestionType;
  label: string;
  help?: string | null;
  required: boolean;
  /** single_choice / multi_choice only: 1–50 options. */
  options?: string[];
  /** short_text / long_text only. Defaults: 200 / 2000. */
  maxLength?: number | null;
};

export type InterestFormDefinition = {
  version: 1;
  /** The fixed fields. Name and email are always asked; phone can be hidden. */
  fields: {
    name: { label?: string | null };
    email: { label?: string | null };
    phone: { enabled: boolean; required: boolean; label?: string | null };
  };
  questions: InterestQuestion[];
  keepMeUpdated: {
    /** Show the optional tick box. Default true. */
    enabled: boolean;
    /** Wording beside the tick. */
    label?: string | null;
  };
  /** Copy the page shows. All optional; Hub UI supplies defaults. */
  wording: {
    intro?: string | null;
    submitLabel?: string | null;
    successMessage?: string | null;
    alreadySignedUpMessage?: string | null;
    closedMessage?: string | null;
  };
};

export const DEFAULT_INTEREST_FORM_DEFINITION: InterestFormDefinition = {
  version: 1,
  fields: {
    name: {},
    email: {},
    phone: { enabled: true, required: false },
  },
  questions: [],
  keepMeUpdated: { enabled: true },
  wording: {},
};

/** Limits the validators enforce (exported so the editor can mirror them). */
export const INTEREST_LIMITS = {
  slugMax: 80,
  titleMax: 160,
  descriptionMax: 5000,
  questionsMax: 30,
  questionLabelMax: 300,
  optionsMax: 50,
  optionMax: 200,
  shortTextMax: 200,
  longTextMax: 2000,
  wordingMax: 2000,
  nameMax: 120,
  emailMax: 254,
  phoneMax: 40,
  srcMax: 64,
} as const;

// ── Pages ────────────────────────────────────────────────────

/**
 * draft  = not yet live (public GET/POST answer 404)
 * open   = live, subject to opens_at / closes_at
 * closed = closed by staff (reopen sets it back to open)
 */
export type InterestPageStatus = "draft" | "open" | "closed";

/** What the public page may accept right now (derived, never stored). */
export type InterestPageState = "not_open_yet" | "open" | "closed";

export type InterestPage = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  /** The topic label sign-ups get. Consent from the tick is scoped to it. */
  labelId: string | null;
  labelName: string | null;
  opensAt: string | null;
  closesAt: string | null;
  status: InterestPageStatus;
  closedAt: string | null;
  formDefinition: InterestFormDefinition;
  createdAt: string;
  updatedAt: string;
};

export type InterestPageWithCounts = InterestPage & {
  state: InterestPageState;
  signupCount: number;
  /** Sign-ups who ticked "Keep me updated". */
  keepMeUpdatedCount: number;
};

// ── Admin API (communications staff; 401 signed out, 403 without comms access) ──

/**
 * POST  /api/communications/interest-pages            body: InterestPageInput → 201 { page: InterestPage }
 * GET   /api/communications/interest-pages            → 200 { pages: InterestPageWithCounts[] }
 * GET   /api/communications/interest-pages/:id        → 200 { page: InterestPageWithCounts }
 * PATCH /api/communications/interest-pages/:id        body: Partial<InterestPageInput> → 200 { page }
 * POST  /api/communications/interest-pages/:id/close  → 200 { page }
 * POST  /api/communications/interest-pages/:id/reopen body?: { closesAt?: string | null } → 200 { page }
 *        (status back to open; a closesAt already in the past is cleared unless a new one is given)
 * GET   /api/communications/interest-pages/:id/signups?limit=&offset= → 200 { signups: InterestSignup[], total }
 * GET   /api/communications/interest-pages/:id/export → text/csv (one column per question)
 *
 * Errors: { error: InterestAdminErrorCode, message, fieldErrors? }
 */
export type InterestPageInput = {
  slug: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  /** Use an existing label… */
  labelId?: string | null;
  /** …or name a new one (found or created by slug). Defaults to the title. */
  labelName?: string | null;
  opensAt?: string | null;
  closesAt?: string | null;
  /** "draft" or "open". Use the close/reopen routes for "closed". Default "open". */
  status?: Exclude<InterestPageStatus, "closed">;
  formDefinition?: InterestFormDefinition;
};

export type InterestAdminErrorCode =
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
  contactId: string | null;
  name: string;
  email: string;
  phone: string | null;
  answers: InterestAnswers;
  keepMeUpdated: boolean;
  /** When the tick's consent was recorded (null when unticked). */
  consentAt: string | null;
  /** The ?src= tag, if any. */
  sourceTag: string | null;
  createdAt: string;
};

// ── Public API (no login) ─────────────────────────────────────

/** The hidden field bots fill in. Leave it empty and visually hidden. */
export const INTEREST_HONEYPOT_FIELD = "website";

/** Query parameter carrying the source tag (also accepted in the body). */
export const INTEREST_SRC_PARAM = "src";

/**
 * GET /api/public/interest/:slug → 200 PublicInterestPage, or 404 { error: "not_found" }.
 * Draft pages are 404. Closed pages still return 200 with state "closed",
 * so the page can show its closed message.
 */
export type PublicInterestPage = {
  slug: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  opensAt: string | null;
  closesAt: string | null;
  state: InterestPageState;
  formDefinition: InterestFormDefinition;
};

/**
 * POST /api/public/interest/:slug[?src=<tag>]
 * Body: InterestSubmitRequest (JSON).
 */
export type InterestSubmitRequest = {
  name: string;
  email: string;
  phone?: string | null;
  /** Keyed by InterestQuestion.id. */
  answers?: InterestAnswers;
  /** Optional. Absent / false = no marketing consent for this topic. */
  keepMeUpdated?: boolean;
  /** Source tag; the ?src= query wins if both are sent. */
  src?: string | null;
  /** Honeypot (INTEREST_HONEYPOT_FIELD). Must be empty. */
  website?: string;
};

/**
 * 201 { ok: true, status: "signed_up", signedUpAt, keepMeUpdated }
 * 200 { ok: true, status: "already_signed_up", signedUpAt (the FIRST sign-up), keepMeUpdated }
 */
export type InterestSubmitSuccess = {
  ok: true;
  status: "signed_up" | "already_signed_up";
  signedUpAt: string;
  keepMeUpdated: boolean;
};

/**
 * 400 invalid (fieldErrors keyed by "name" | "email" | "phone" | "answers.<id>")
 * 404 not_found (no such page, or a draft)
 * 409 not_open_yet (before opensAt)
 * 410 closed (closed by staff or past closesAt)
 * 429 rate_limited (+ Retry-After header and retryAfter seconds)
 * 500 unavailable
 */
export type InterestSubmitErrorCode =
  | "invalid"
  | "not_found"
  | "not_open_yet"
  | "closed"
  | "rate_limited"
  | "unavailable";

export type InterestSubmitError = {
  ok: false;
  error: InterestSubmitErrorCode;
  message: string;
  fieldErrors?: InterestFieldErrors;
  retryAfter?: number;
};

export type InterestSubmitResponse = InterestSubmitSuccess | InterestSubmitError;
