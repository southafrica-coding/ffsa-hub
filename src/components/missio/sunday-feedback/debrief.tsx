import Link from "next/link";
import type { SundayDebriefView } from "@/lib/missio/sunday-feedback/types";
import styles from "./debrief.module.css";

/** Where the team notes live now (Sundays → Team feedback tab). */
export const TEAM_FEEDBACK_HREF = "/missio/sundays/feedback";

/**
 * Last Sunday on the Sundays board. The team notes moved to Sundays →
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
        <p className={styles.body}>This Sunday’s team notes now live in the Team feedback tab, with earlier Sundays kept there too.</p>
        <Link href={TEAM_FEEDBACK_HREF} className={styles.open} data-testid="sunday-feedback-open-volunteers">
          Open Team feedback
        </Link>
      </div>
    </section>
  );
}
