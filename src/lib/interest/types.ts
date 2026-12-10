/**
 * Interest sign-up pages: the UI's types, from the data contract in
 * docs/contracts/comms-interest-pages.md (migration 510, draft PR #859).
 * The contract types form_definition and answers as Json and asks the app to
 * define its own InterestFormDefinition from section 2; this is that file.
 *
 * TODO(contract): staff and submit API response shapes are not in the
 * contract yet. InterestPage / InterestSignupRow follow the table rows plus
 * the joins a staff screen needs; adjust in src/lib/interest/client.ts.
 */

// ── form_definition v1 (contract §2) ────────────────────────────────
export const STANDARD_FIELD_KEYS = ["first_name", "last_name", "email", "phone"] as const;
export type StandardFieldKey = (typeof STANDARD_FIELD_KEYS)[number];

export type StandardField = { show: boolean; required: boolean; label?: string };

export const QUESTION_TYPES = ["text", "textarea", "single_choice", "multi_choice", "yes_no", "number", "date"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  text: "Short text",
  textarea: "Longer text",
  single_choice: "Pick one",
  multi_choice: "Pick any",
  yes_no: "Yes or no",
  number: "Number",
  date: "Date",
};

export type QuestionOption = { value: string; label: string };

export type InterestQuestion = {
  /** ^[a-z][a-z0-9_]{0,39}$ — the key in answers. Never changed once saved. */
  id: string;
  type: QuestionType;
  label: string;
  required: boolean;
  help?: string;
  /** single_choice / multi_choice only (2–30). */
  options?: QuestionOption[];
};

export type InterestWording = {
  submit_label: string;
  consent_label: string;
  consent_help?: string;
  success_message: string;
  closed_message: string;
};

export type InterestFormDefinition = {
  version: 1;
  fields: Record<StandardFieldKey, StandardField>;
  questions: InterestQuestion[];
  wording: InterestWording;
};

export const DEFAULT_FIELD_LABELS: Record<StandardFieldKey, string> = {
  first_name: "First name",
  last_name: "Last name",
  email: "Email",
  phone: "Phone / WhatsApp",
};

/** The contract's "minimal form" for new pages. */
export function defaultFormDefinition(): InterestFormDefinition {
  return {
    version: 1,
    fields: {
      first_name: { show: true, required: true, label: "First name" },
      last_name: { show: true, required: false, label: "Last name" },
      email: { show: true, required: true, label: "Email" },
      phone: { show: false, required: false, label: "Phone / WhatsApp" },
    },
    questions: [],
    wording: {
      submit_label: "Sign me up",
      consent_label: "Keep me updated about this",
      consent_help: "We will email you news about this topic. You can unsubscribe any time.",
      success_message: "Thank you, we have your details.",
      closed_message: "This sign-up is closed. Thank you for your interest.",
    },
  };
}

/** Answer values as the server stores them (contract §2). */
export type AnswerValue = string | string[] | boolean | number;
export type InterestAnswers = Record<string, AnswerValue>;

// ── Rows the staff screens show ──────────────────────────────────────
export type InterestPageStatus = "open" | "closed" | "scheduled";

export type InterestPage = {
  id: string;
  slug: string;
  label_id: string;
  title: string;
  blurb: string | null;
  cover_image_url: string | null;
  form_definition: InterestFormDefinition;
  opens_at: string | null;
  closes_at: string | null;
  is_closed: boolean;
  created_at: string;
  updated_at: string;
  /** TODO(contract): joined by the staff API. */
  label?: { id: string; name: string; color: string | null } | null;
  signup_count?: number;
  keep_updated_count?: number;
};

export type InterestSignupRow = {
  id: string;
  page_id: string;
  answers: InterestAnswers;
  keep_updated: boolean;
  source: string | null;
  created_at: string;
  updated_at: string;
  /** TODO(contract): joined by the staff API. */
  contact: { id: string; first_name: string | null; last_name: string | null; email: string | null; phone: string | null } | null;
};

/** What staff send on create / save (table columns they may set). */
export type InterestPageInput = {
  slug: string;
  label_id: string;
  title: string;
  blurb: string | null;
  cover_image_url: string | null;
  form_definition: InterestFormDefinition;
  opens_at: string | null;
  closes_at: string | null;
};

/** The public view row (contract §4), plus a closed page's title + message. */
export type PublicInterestPage = {
  slug: string;
  title: string;
  blurb: string | null;
  cover_image_url: string | null;
  form_definition: InterestFormDefinition;
  opens_at: string | null;
  closes_at: string | null;
};

export type InterestSignupInput = {
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  answers: InterestAnswers;
  keep_updated: boolean;
  src: string | null;
  /** Honeypot. Always empty from real people. */
  website: string;
};

export type InterestSignupResult = { status: "signed_up" } | { status: "already_signed_up"; signedUpAt: string | null };

export type InterestFieldKey = StandardFieldKey | `q:${string}`;
export type InterestFieldErrors = Partial<Record<InterestFieldKey, string>>;

/** Limits from the contract's validator (§2), mirrored for early feedback. */
export const INTEREST_LIMITS = {
  titleMax: 120,
  blurbMax: 2000,
  slugMin: 3,
  slugMax: 60,
  fieldLabelMax: 80,
  questionsMax: 30,
  questionIdMax: 40,
  questionLabelMax: 200,
  helpMax: 300,
  optionsMin: 2,
  optionsMax: 30,
  optionLabelMax: 120,
  textAnswerMax: 2000,
  submitLabelMax: 60,
  consentLabelMax: 200,
  consentHelpMax: 500,
  messageMax: 500,
  coverUrlMax: 2048,
  sourceMax: 64,
} as const;

/**
 * Main list offered on a closed page ("Join FFSA News").
 * TODO(contract): switch to MAIN_LIST_SLUG from src/lib/comms/contracts.ts
 * once #855 lands (it is "ffsa-family" on that branch).
 */
export const FFSA_NEWS_JOIN_PATH = "/subscribe/ffsa-family";

/** Hub privacy agreement, linked from every public interest page. */
export const PRIVACY_NOTICE_PATH = "/legal/consent";
