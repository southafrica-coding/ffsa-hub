/**
 * Interest sign-up pages: the UI's view of Hub Backend's API contract,
 * src/lib/interest/contracts.ts (draft #861, feat/interest-signups-api).
 * Contract types are re-exported from there unchanged; this file only adds
 * UI-side names, labels and helpers. Never redefine a contract shape here.
 */
import {
  DEFAULT_INTEREST_FORM_DEFINITION,
  INTEREST_LIMITS as CONTRACT_LIMITS,
  INTEREST_QUESTION_TYPES,
  type InterestAnswers as ContractAnswers,
  type InterestAnswerValue,
  type InterestFormDefinition,
  type InterestOption,
  type InterestPage,
  type InterestPageInput,
  type InterestPageState,
  type InterestPageWithCounts,
  type InterestQuestion,
  type InterestQuestionType,
  type InterestSignup,
  type InterestStandardField,
  type InterestSubmitRequest,
  type InterestSubmitSuccess,
  type PublicInterestPage,
  type PublicInterestPageClosed,
} from "./contracts";

export type {
  InterestFormDefinition,
  InterestPage,
  InterestPageInput,
  InterestPageState,
  InterestPageWithCounts,
  InterestQuestion,
  InterestSignup,
  InterestSubmitRequest,
  InterestSubmitSuccess,
  PublicInterestPage,
  PublicInterestPageClosed,
};

// ── form_definition v1 ──────────────────────────────────────────────
export const STANDARD_FIELD_KEYS = ["first_name", "last_name", "email", "phone"] as const;
export type StandardFieldKey = (typeof STANDARD_FIELD_KEYS)[number];
export type StandardField = InterestStandardField;

export const QUESTION_TYPES = INTEREST_QUESTION_TYPES;
export type QuestionType = InterestQuestionType;

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  text: "Short text",
  textarea: "Longer text",
  single_choice: "Pick one",
  multi_choice: "Pick any",
  yes_no: "Yes or no",
  number: "Number",
  date: "Date",
};

export type QuestionOption = InterestOption;
export type InterestWording = InterestFormDefinition["wording"];

export const DEFAULT_FIELD_LABELS: Record<StandardFieldKey, string> = {
  first_name: "First name",
  last_name: "Last name",
  email: "Email",
  phone: "Phone / WhatsApp",
};

/** A fresh copy of the contract's default form (DEFAULT_INTEREST_FORM_DEFINITION). */
export function defaultFormDefinition(): InterestFormDefinition {
  return JSON.parse(JSON.stringify(DEFAULT_INTEREST_FORM_DEFINITION)) as InterestFormDefinition;
}

export type AnswerValue = Exclude<InterestAnswerValue, null>;
export type InterestAnswers = ContractAnswers;

/** UI alias of the contract's derived page state. */
export type InterestPageStatus = InterestPageState;

/** Public submit result the form needs. */
export type InterestSignupResult = Pick<InterestSubmitSuccess, "status" | "signedUpAt">;

/** Field keys the form shows errors on. The server's keys are mapped in errors.ts. */
export type InterestFieldKey = StandardFieldKey | `q:${string}`;
export type InterestFieldErrors = Partial<Record<InterestFieldKey, string>>;

/**
 * The contract's limits, plus two UI-only ones the contract leaves to 510's
 * checks (question id length, consent help length).
 */
export const INTEREST_LIMITS = {
  ...CONTRACT_LIMITS,
  sourceMax: CONTRACT_LIMITS.srcMax,
  helpMax: CONTRACT_LIMITS.questionHelpMax,
  questionIdMax: 40,
  consentHelpMax: 500,
} as const;

/**
 * Main list offered on a closed page ("Join FFSA News").
 * TODO(contract): switch to MAIN_LIST_SLUG from src/lib/comms/contracts.ts
 * once #855 lands (it is "ffsa-family" on that branch).
 */
export const FFSA_NEWS_JOIN_PATH = "/subscribe/ffsa-family";

/** Hub privacy agreement, linked from every public interest page. */
export const PRIVACY_NOTICE_PATH = "/legal/consent";
