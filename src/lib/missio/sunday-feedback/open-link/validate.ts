import { asRating } from "../format";
import { SUNDAY_FEEDBACK_TEAM_KINDS, type SundayFeedbackTeamKind } from "../teams";
import { cleanString, codePoints, teamAnswersWithinCap, TEXT_MAX } from "../validate";
import { OPEN_FIELD_ERROR } from "./copy";

/** Request bodies bigger than this are refused (413) before they are parsed. Same 16 KiB as team_answers. */
export const OPEN_BODY_MAX_BYTES = 16 * 1024;
export const OPEN_NAME_MAX = 120;

export type OpenLinkDraft = {
  teamKind: string;
  name: string;
  overall: number | string | null;
  details: string;
  /** Honeypot. Humans never see it; a filled value is a bot. */
  website?: string;
};

export type OpenLinkPayload = {
  teamKind: SundayFeedbackTeamKind;
  name: string;
  /** Lower-cased name: one entry per team, Sunday and person. */
  nameKey: string;
  overall: number | null;
  details: string | null;
  /** What is stored in team_answers: only {overall, details}, only what was answered. */
  teamAnswers: { overall?: number; details?: string };
};

export type OpenLinkFieldErrors = Partial<Record<"teamKind" | "name" | "overall" | "details" | "form", string>>;

export function emptyOpenDraft(): OpenLinkDraft {
  return { teamKind: "", name: "", overall: null, details: "", website: "" };
}

export function isTeamKind(value: unknown): value is SundayFeedbackTeamKind {
  return typeof value === "string" && (SUNDAY_FEEDBACK_TEAM_KINDS as string[]).includes(value);
}

const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;

export function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  return cleanString(value).replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
}

export function validateOpenLink(
  input: OpenLinkDraft,
): { ok: true; payload: OpenLinkPayload } | { ok: false; fieldErrors: OpenLinkFieldErrors } {
  const fieldErrors: OpenLinkFieldErrors = {};

  const teamKind = isTeamKind(input.teamKind) ? input.teamKind : null;
  if (!teamKind) fieldErrors.teamKind = OPEN_FIELD_ERROR.team;

  const name = cleanName(input.name);
  if (!name) fieldErrors.name = OPEN_FIELD_ERROR.name;
  else if (codePoints(name) > OPEN_NAME_MAX) fieldErrors.name = OPEN_FIELD_ERROR.nameLong;

  const hasRating = input.overall !== null && input.overall !== undefined && input.overall !== "";
  const overall = hasRating ? asRating(input.overall) : null;
  if (hasRating && overall == null) fieldErrors.overall = "Choose a score from 1 to 5.";

  const rawDetails = typeof input.details === "string" ? cleanString(input.details).trim() : "";
  if (codePoints(rawDetails) > TEXT_MAX) fieldErrors.details = OPEN_FIELD_ERROR.details;
  const details = rawDetails || null;

  const teamAnswers: OpenLinkPayload["teamAnswers"] = {};
  if (overall != null) teamAnswers.overall = overall;
  if (details && !fieldErrors.details) teamAnswers.details = details;
  if (!teamAnswersWithinCap(teamAnswers)) fieldErrors.details = OPEN_FIELD_ERROR.details;

  if (!fieldErrors.overall && !fieldErrors.details && overall == null && !details) fieldErrors.form = OPEN_FIELD_ERROR.empty;

  if (Object.keys(fieldErrors).length > 0 || !teamKind) return { ok: false, fieldErrors };
  return {
    ok: true,
    payload: { teamKind, name, nameKey: name.normalize("NFC").toLowerCase(), overall, details, teamAnswers },
  };
}
