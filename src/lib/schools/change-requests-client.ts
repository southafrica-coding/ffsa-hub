/** Client-safe helpers for application change requests. No Node crypto. */

/** Question ids whose answers must not change on resubmit. */
export const LOCKED_ANSWER_QUESTION_IDS = new Set(["email"]);

export type ApplicationAnswer = {
  question_id: string;
  question_label: string;
  answer: string;
};

export function isLockedAnswerQuestion(
  questionId: string,
  questionLabel?: string | null
): boolean {
  if (LOCKED_ANSWER_QUESTION_IDS.has(questionId)) return true;
  return (questionLabel ?? "").trim().toLowerCase() === "email";
}
