"use client";

/**
 * Staff Overview card for HULC Follow-up: counts only, no names.
 * Someone without a HULC role (Leadership Team or a department member alone) gets the
 * disabled "Needs a HULC role" variant.
 */
import { FOLLOW_UP_CARD } from "./copy";
import { Tile, cx } from "./parts";
import styles from "./hulc.module.css";
import type { FollowUpCounts } from "./view-models";

export type FollowUpCardProps =
  | { variant: "counts"; counts: FollowUpCounts; onOpen: () => void }
  | { variant: "needs_role" };

export function FollowUpCard(props: FollowUpCardProps) {
  if (props.variant === "needs_role") {
    return (
      <div className={cx(styles.overviewCard, styles.overviewCardDisabled)} data-state="needs-role">
        <p className={styles.eyebrow}>{FOLLOW_UP_CARD.eyebrow}</p>
        <h2 className={styles.sectionTitle}>{FOLLOW_UP_CARD.title}</h2>
        <p className={styles.muted}>
          <strong>{FOLLOW_UP_CARD.needsRole}.</strong> {FOLLOW_UP_CARD.needsRoleBody}
        </p>
      </div>
    );
  }

  const { counts, onOpen } = props;
  return (
    <section className={styles.overviewCard}>
      <p className={styles.eyebrow}>{FOLLOW_UP_CARD.eyebrow}</p>
      <h2 className={styles.sectionTitle}>{FOLLOW_UP_CARD.title}</h2>
      <div className={styles.tiles}>
        <Tile value={counts.waiting} label={FOLLOW_UP_CARD.waiting} />
        <Tile value={counts.overdue} label={FOLLOW_UP_CARD.overdue} alert={counts.overdue > 0} />
        <Tile value={counts.active} label={FOLLOW_UP_CARD.active} />
      </div>
      <button type="button" className={styles.secondary} onClick={onOpen}>
        {FOLLOW_UP_CARD.open}
      </button>
    </section>
  );
}
