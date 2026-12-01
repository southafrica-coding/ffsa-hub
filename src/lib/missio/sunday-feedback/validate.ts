import { FIELD_ERROR } from "./copy";
import { asRating, clipText, formatCelebrateFollowup } from "./format";
import {
  ALLOWED_TEAM_ANSWER_KEYS,
  type SundayFeedbackTeamKind,
  type TeamQuestionField,
  teamCopy,
} from "./teams";

/** Text limits are in characters as Postgres length() counts them: Unicode code points, not UTF-16 units. */
export const TEXT_MAX = 2000;
export const NAME_MAX = 200;
/** 472 CHECK octet_length(team_answers::text) <= 16384. */
export const TEAM_ANSWERS_MAX_BYTES = 16384;
/** The token route refuses a bigger request body (413) before parsing it. */
export const SUBMIT_BODY_MAX_BYTES = 32 * 1024;

/**
 * Postgres can't store U+0000 in text or jsonb, nor a lone UTF-16 surrogate.
 * NULs are removed and lone surrogates become U+FFFD before anything is checked.
 */
export function cleanString(value: string): string {
  return value
    .replace(/\u0000/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
}

const clean = (value: unknown): string => (typeof value === "string" ? cleanString(value) : "");

/** Unicode code points, as Postgres length() counts them. */
export const codePoints = (value: string): number => [...value].length;

/** UTF-8 byte length. Same as Buffer.byteLength(text, "utf8"); works in the browser too (the form imports this file). */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** UTF-8 bytes of JSON.stringify(value), i.e. Buffer.byteLength(JSON.stringify(value), "utf8"). */
export function jsonBytes(value: unknown): number {
  return utf8Bytes(JSON.stringify(value));
}

/**
 * UTF-8 bytes of Postgres's jsonb text (what 472's CHECK
 * octet_length(team_answers::text) measures). jsonb prints `": "` and `", "`
 * at every depth, so for a flat object this is JSON.stringify plus
 * 2 * keys - 1 bytes. Checked against a real PG17 in pg.integration.test.ts.
 * (Numbers are printed as JS does; team answers are strings.)
 */
export function pgJsonbTextBytes(value: Record<string, unknown>): number {
  return utf8Bytes(pgJsonbText(value));
}

/** jsonb's text form: ", " between items and ": " after keys, at every depth. Key order doesn't change the size. */
function pgJsonbText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pgJsonbText).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${JSON.stringify(k)}: ${pgJsonbText(v)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * The 16 KiB team_answers cap. Both must hold: the app rule
 * Buffer.byteLength(JSON.stringify(x)) <= 16384, and the database's own
 * measure (pgJsonbTextBytes), which is a few bytes bigger for the same object.
 */
export function teamAnswersWithinCap(value: Record<string, unknown>): boolean {
  return jsonBytes(value) <= TEAM_ANSWERS_MAX_BYTES && pgJsonbTextBytes(value) <= TEAM_ANSWERS_MAX_BYTES;
}

export type SundayFeedbackDraft = {
  rating: number | null | "";
  wentWell: string;
  improve: string;
  issues: string;
  personName: string;
  personNote: string;
  teamAnswers: Record<string, string>;
};

export type SundayFeedbackPayload = {
  rating: number;
  wentWell: string;
  improve: string;
  issues: string | null;
  celebrateFollowup: string | null;
  teamAnswers: Record<string, unknown>;
};

export type FieldErrors = Partial<Record<"rating" | "wentWell" | "improve" | "issues" | "personName" | "personNote" | string, string>>;

export function emptyDraft(): SundayFeedbackDraft {
  return {
    rating: null,
    wentWell: "",
    improve: "",
    issues: "",
    personName: "",
    personNote: "",
    teamAnswers: {},
  };
}

function scaleValue(raw: unknown): number | null {
  return asRating(raw);
}

export function sanitizeTeamAnswers(
  raw: Record<string, unknown> | null | undefined,
  kind: SundayFeedbackTeamKind | null,
  fields?: readonly TeamQuestionField[],
): Record<string, unknown> {
  if (!kind) return {};
  // Explicit field definitions (tests, future per-team config) bring their own keys.
  const allowed = new Set(fields ? fields.map((field) => field.key) : ALLOWED_TEAM_ANSWER_KEYS[kind]);
  const defs = fields ?? teamCopy(kind).fields;
  const out: Record<string, unknown> = {};
  for (const field of defs) {
    if (!allowed.has(field.key)) continue;
    const value = raw?.[field.key];
    if (field.kind === "scale") {
      const rating = scaleValue(value);
      if (rating != null) out[field.key] = rating;
    } else {
      const text = typeof value === "string" ? clipText(cleanString(value), TEXT_MAX) : null;
      if (text) out[field.key] = text;
    }
  }
  return out;
}

export function validateSundayFeedback(
  input: SundayFeedbackDraft,
  kind: SundayFeedbackTeamKind | null,
  options: { fields?: readonly TeamQuestionField[] } = {},
): { ok: true; payload: SundayFeedbackPayload; fieldErrors: FieldErrors } | { ok: false; payload: null; fieldErrors: FieldErrors } {
  const fieldErrors: FieldErrors = {};
  const rawTeam = input.teamAnswers && typeof input.teamAnswers === "object" ? input.teamAnswers : {};
  const draft: SundayFeedbackDraft = {
    rating: input.rating,
    wentWell: clean(input.wentWell),
    improve: clean(input.improve),
    issues: clean(input.issues),
    personName: clean(input.personName),
    personNote: clean(input.personNote),
    teamAnswers: Object.fromEntries(
      Object.entries(rawTeam).map(([key, value]) => [key, typeof value === "string" ? cleanString(value) : value]),
    ) as Record<string, string>,
  };
  const fields = kind ? (options.fields ?? teamCopy(kind).fields) : [];
  const rating = asRating(draft.rating);
  if (rating == null) fieldErrors.rating = FIELD_ERROR.rating;

  const wentWell = clipText(draft.wentWell, TEXT_MAX);
  if (!wentWell) fieldErrors.wentWell = FIELD_ERROR.wentWell;
  else if (codePoints((draft.wentWell ?? "").trim()) > TEXT_MAX) fieldErrors.wentWell = FIELD_ERROR.issues;

  const improve = clipText(draft.improve, TEXT_MAX);
  if (!improve) fieldErrors.improve = FIELD_ERROR.improve;
  else if (codePoints((draft.improve ?? "").trim()) > TEXT_MAX) fieldErrors.improve = FIELD_ERROR.issues;

  const issuesRaw = draft.issues?.trim() ?? "";
  if (codePoints(issuesRaw) > TEXT_MAX) fieldErrors.issues = FIELD_ERROR.issues;
  const issues = issuesRaw ? issuesRaw : null;

  const personName = draft.personName?.trim() ?? "";
  if (codePoints(personName) > NAME_MAX) fieldErrors.personName = FIELD_ERROR.personName;
  const personNote = draft.personNote?.trim() ?? "";
  if (codePoints(personNote) > TEXT_MAX) fieldErrors.personNote = FIELD_ERROR.personNote;

  const celebrateFollowup = formatCelebrateFollowup(personName, personNote);
  if (celebrateFollowup && codePoints(celebrateFollowup) > TEXT_MAX && !fieldErrors.personName && !fieldErrors.personNote) {
    fieldErrors.personNote = FIELD_ERROR.celebrate;
  }

  const teamAnswers = sanitizeTeamAnswers(draft.teamAnswers, kind, fields);
  if (!teamAnswersWithinCap(teamAnswers)) fieldErrors.teamAnswers = FIELD_ERROR.teamAnswersTooLarge;
  if (kind) {
    for (const field of fields) {
      const value = draft.teamAnswers[field.key];
      if (field.kind === "text" && typeof value === "string" && codePoints(value.trim()) > TEXT_MAX) {
        fieldErrors[`team.${field.key}`] = FIELD_ERROR.issues;
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0 || rating == null || !wentWell || !improve) {
    return { ok: false, payload: null, fieldErrors };
  }

  return {
    ok: true,
    fieldErrors: {},
    payload: {
      rating,
      wentWell,
      improve,
      issues,
      celebrateFollowup,
      teamAnswers,
    },
  };
}
