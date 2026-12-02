import Link from "next/link";
import { asRating } from "@/lib/missio/sunday-feedback/format";
import { teamCopy, type TeamQuestionField } from "@/lib/missio/sunday-feedback/teams";
import type { SundayDebriefView } from "@/lib/missio/sunday-feedback/types";
import styles from "./debrief.module.css";

/** Where the team notes live now (Volunteers → Team feedback tab). */
export const TEAM_FEEDBACK_HREF = "/missio/volunteers?tab=feedback";

function teamAnswerRow(field: TeamQuestionField, value: unknown): { label: string; value: string } | null {
  if (value == null || value === "") return null;
  if (field.kind === "scale") {
    const rating = asRating(value);
    if (rating == null) return null;
    return { label: "Rating", value: `${rating}/5` };
  }
  return { label: "Details", value: String(value) };
}

/** Short labels so the facts grid stays inside 390px. Empty answers are omitted.
 * Unknown keys (including leftover Tech `av_quality` / `equipment` rows) are
 * shown with the stored key as the label so the notes never crash; they
 * are not remapped to Rating/Details. Used by Volunteers → Team feedback.
 */
export function teamAnswerFacts(
  teamAnswers: Record<string, unknown> | null | undefined,
  kind: SundayDebriefView["teams"][number]["kind"],
): Array<{ label: string; value: string }> {
  const answers = teamAnswers ?? {};
  const rows: Array<{ label: string; value: string }> = [];
  const seen = new Set<string>();
  const fields = kind ? teamCopy(kind).fields : [];
  for (const field of fields) {
    seen.add(field.key);
    const row = teamAnswerRow(field, answers[field.key]);
    if (row) rows.push(row);
  }
  for (const [key, value] of Object.entries(answers)) {
    if (seen.has(key) || value == null || value === "") continue;
    rows.push({ label: key, value: String(value) });
  }
  return rows;
}

/**
 * Last Sunday on the Sundays board. The team notes moved to Volunteers →
 * Team feedback (Jack, 2 Dec 2026), so this is a small link card now.
 * Only the date from `view` is used.
 */
export function SundayDebrief({ view }: { view: Pick<SundayDebriefView, "serviceDateLabel"> }) {
  return (
    <section className={styles.panel} data-testid="sunday-feedback-debrief" aria-labelledby="sunday-debrief-title">
      <p className={styles.eyebrow}>Last Sunday</p>
      <div className={styles.card}>
        <h2 id="sunday-debrief-title" className={styles.title}>
          Team feedback
        </h2>
        <p className={styles.date}>{view.serviceDateLabel}</p>
        <p className={styles.body}>This week’s team notes now live in Volunteers, with earlier Sundays kept there too.</p>
        <Link href={TEAM_FEEDBACK_HREF} className={styles.open} data-testid="sunday-feedback-open-volunteers">
          Open Volunteers
        </Link>
      </div>
    </section>
  );
}
