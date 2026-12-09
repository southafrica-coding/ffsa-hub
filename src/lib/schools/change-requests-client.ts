/** Client-safe helpers for application change requests. No Node crypto. */

/** Question ids whose answers must not change on resubmit. */
export const LOCKED_ANSWER_QUESTION_IDS = new Set(["email"]);

/** Identity / track rows stored beside the form answers. Never editable here. */
export const SYNTHETIC_LOCKED_QUESTION_IDS = new Set([
  "email",
  "first_name",
  "last_name",
  "phone",
  "date_of_birth",
  "gender",
  "nationality",
  "country",
  "city",
  "home_country",
  "program_track",
]);

export type ApplicationAnswer = {
  question_id: string;
  question_label: string;
  answer: string;
};

export function isLockedAnswerQuestion(
  questionId: string,
  questionLabel?: string | null,
  systemKey?: string | null
): boolean {
  if (LOCKED_ANSWER_QUESTION_IDS.has(questionId)) return true;
  if (SYNTHETIC_LOCKED_QUESTION_IDS.has(questionId)) return true;
  if (systemKey && systemKey.trim() !== "") return true;
  return (questionLabel ?? "").trim().toLowerCase() === "email";
}
