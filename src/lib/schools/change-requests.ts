import { createHash, randomBytes } from "node:crypto";
import type { StoredApplicationStatus } from "./applicant-pipeline-stage";

/** How long an unused edit link stays valid. */
export const CHANGE_REQUEST_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export const CHANGE_REQUEST_NOTE_MAX = 4000;

import {
  LOCKED_ANSWER_QUESTION_IDS,
  isLockedAnswerQuestion,
  type ApplicationAnswer,
} from "./change-requests-client";

export { LOCKED_ANSWER_QUESTION_IDS, isLockedAnswerQuestion, type ApplicationAnswer };

export const TERMINAL_SEND_BACK_STATUSES = new Set([
  "accepted",
  "rejected",
  "waitlisted",
  "cancelled",
]);

export type FormSectionQuestion = {
  id: string;
  label: string;
  type: string;
  sort_order?: number;
  description?: string | null;
  is_required?: boolean;
  options?: string[] | null;
  system_key?: string | null;
};

export type ChangeRequestRow = {
  id: string;
  application_response_id: string;
  program_id: string;
  requested_by: string;
  note: string;
  section_ids: string[];
  token_hash: string;
  expires_at: string;
  consumed_at: string | null;
  superseded_at: string | null;
  previous_status: string | null;
  draft_answers: ApplicationAnswer[] | null;
  created_at: string;
};

export function hashChangeRequestToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function createChangeRequestToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashChangeRequestToken(raw) };
}

export function changeRequestExpiry(from = new Date()): Date {
  return new Date(from.getTime() + CHANGE_REQUEST_TTL_MS);
}

export function normalizeNote(note: unknown): string | null {
  if (typeof note !== "string") return null;
  const trimmed = note.trim();
  if (trimmed.length < 1 || trimmed.length > CHANGE_REQUEST_NOTE_MAX) return null;
  return trimmed;
}

export function normalizeSectionIds(value: unknown): string[] | null {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !isUuid(item)) return null;
    if (seen.has(item)) continue;
    seen.add(item);
    ids.push(item);
  }
  return ids;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isOpenChangeRequest(
  row: Pick<ChangeRequestRow, "consumed_at" | "superseded_at" | "expires_at">,
  now = new Date()
): boolean {
  if (row.consumed_at || row.superseded_at) return false;
  return new Date(row.expires_at).getTime() > now.getTime();
}

export function changeRequestAccessError(
  row: Pick<ChangeRequestRow, "consumed_at" | "superseded_at" | "expires_at"> | null,
  now = new Date()
): "unknown_token" | "consumed" | "expired" | null {
  if (!row) return "unknown_token";
  if (row.consumed_at || row.superseded_at) return "consumed";
  if (new Date(row.expires_at).getTime() <= now.getTime()) return "expired";
  return null;
}

/**
 * Sending back from a decided application needs the same confirm already
 * used when moving someone off accepted.
 */
export function sendBackNeedsConfirm(status: string | null | undefined): boolean {
  return TERMINAL_SEND_BACK_STATUSES.has(status ?? "");
}

export function mergeApplicationAnswers(
  existing: readonly ApplicationAnswer[],
  incoming: readonly ApplicationAnswer[]
): ApplicationAnswer[] {
  const incomingById = new Map<string, ApplicationAnswer>();
  for (const answer of incoming) {
    if (!answer?.question_id || typeof answer.answer !== "string") continue;
    if (isLockedAnswerQuestion(answer.question_id, answer.question_label)) continue;
    incomingById.set(answer.question_id, {
      question_id: answer.question_id,
      question_label: answer.question_label || existing.find((row) => row.question_id === answer.question_id)?.question_label || "",
      answer: answer.answer,
    });
  }

  const seen = new Set<string>();
  const merged: ApplicationAnswer[] = [];
  for (const row of existing) {
    seen.add(row.question_id);
    if (isLockedAnswerQuestion(row.question_id, row.question_label)) {
      merged.push(row);
      continue;
    }
    merged.push(incomingById.get(row.question_id) ?? row);
  }
  for (const [id, row] of incomingById) {
    if (seen.has(id)) continue;
    merged.push(row);
  }
  return merged;
}

export function filterValidSectionIds(
  requested: readonly string[],
  sections: readonly FormSectionQuestion[]
): string[] {
  const allowed = new Set(
    sections.filter((section) => section.type === "section_header").map((section) => section.id)
  );
  return requested.filter((id) => allowed.has(id));
}

/** The section_header id that a question sits under, if any. */
export function sectionIdForQuestion(
  questions: readonly FormSectionQuestion[],
  questionId: string
): string | null {
  const ordered = [...questions].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  let current: string | null = null;
  for (const question of ordered) {
    if (question.type === "section_header") current = question.id;
    if (question.id === questionId) {
      return question.type === "section_header" ? question.id : current;
    }
  }
  return null;
}

export function questionIsFlagged(
  questions: readonly FormSectionQuestion[],
  questionId: string,
  flaggedSectionIds: readonly string[]
): boolean {
  if (flaggedSectionIds.length === 0) return false;
  const sectionId = sectionIdForQuestion(questions, questionId);
  return sectionId != null && flaggedSectionIds.includes(sectionId);
}

export function answersForEdit(
  submitted: readonly ApplicationAnswer[],
  draft: readonly ApplicationAnswer[] | null | undefined
): ApplicationAnswer[] {
  if (!draft || draft.length === 0) return [...submitted];
  return mergeApplicationAnswers(submitted, draft);
}

export function updateUrl(siteUrl: string, rawToken: string): string {
  return `${siteUrl.replace(/\/$/, "")}/apply/update/${rawToken}`;
}

export type SectionLabel = { id: string; label: string };

export function flaggedSectionLabels(
  sections: readonly FormSectionQuestion[],
  sectionIds: readonly string[]
): SectionLabel[] {
  const byId = new Map(sections.map((section) => [section.id, section.label]));
  return sectionIds
    .map((id) => {
      const label = byId.get(id);
      return label ? { id, label } : null;
    })
    .filter((row): row is SectionLabel => row != null);
}

/** Expiry and CTA that must survive a program email override. */
export function changesRequestedEmailGuarantees(input: {
  updateUrl: string;
  expiresAt: Date | string;
}): {
  cta: { label: string; url: string };
  notice: { label: string; html: string };
} {
  const expires = formatExpiry(input.expiresAt);
  return {
    cta: { label: "Update my application", url: input.updateUrl },
    notice: {
      label: "Your link",
      html:
        `You don't need a Hub account. This link is just for your application and expires on ${escapeHtml(expires)}. ` +
        `If it has expired, reply to this email and we'll send you a new one.`,
    },
  };
}

export function formatExpiry(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleDateString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function previousStatusOrNull(
  status: string | null | undefined
): StoredApplicationStatus | null {
  return (status as StoredApplicationStatus) ?? null;
}
