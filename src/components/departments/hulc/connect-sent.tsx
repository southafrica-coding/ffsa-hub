"use client";

/**
 * After the connect card: thank-you, the offline "waiting to send" variant, and the one
 * closed state (every 404 card_closed, and any link that isn't a card). There is deliberately
 * no Instagram button or slot.
 */
import { CONNECT, SENT } from "./copy";
import { Masthead } from "./parts";
import styles from "./hulc.module.css";
import type { ThisWeekItem } from "./view-models";

export type ConnectSentVariant = "sent" | "queued" | "closed";

export interface ConnectSentProps {
  variant: ConnectSentVariant;
  /** The first name they typed on the card, for "Thank you, Lerato!". */
  firstName?: string | null;
  /** They said they're under 18: no WhatsApp promise. */
  under18?: boolean;
  /** "Save The Hub" / add to home screen. Hidden when not given (e.g. already installed). */
  onSaveHub?: () => void;
  /** NOT IN CONTRACT YET: nothing returns the campus's week for a token. Hidden when not given. */
  thisWeek?: ThisWeekItem[];
}

export function ConnectSent({ variant, firstName, under18, onSaveHub, thisWeek }: ConnectSentProps) {
  if (variant === "closed") return <ConnectClosed />;

  const queued = variant === "queued";
  return (
    <main className={styles.screen} data-variant={variant}>
      <div className={styles.stack}>
        <Masthead eyebrow={SENT.eyebrow} title={queued ? SENT.queuedTitle(firstName) : SENT.title(firstName)} />
        {queued ? (
          <p className={`${styles.banner} ${styles.bannerWarn}`} role="status">
            {SENT.queuedBody}
          </p>
        ) : (
          <p className={styles.lede}>{under18 ? SENT.bodyUnder18 : SENT.body}</p>
        )}
        {onSaveHub ? (
          <section className={styles.panel}>
            <h2 className={styles.sectionTitle}>{SENT.saveHubTitle}</h2>
            <p className={styles.muted}>{SENT.saveHubBody}</p>
            <button type="button" className={styles.secondary} onClick={onSaveHub}>
              {SENT.saveHub}
            </button>
          </section>
        ) : null}
        {thisWeek && thisWeek.length > 0 ? (
          <section className={styles.stackTight} aria-label={SENT.thisWeek}>
            <h2 className={styles.sectionTitle}>{SENT.thisWeek}</h2>
            <ul className={styles.list}>
              {thisWeek.map((item) => (
                <li key={item.id} className={styles.storyItem}>
                  <span className={styles.rowName}>{item.label}</span>
                  <span className={styles.rowMeta}>{item.when}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </main>
  );
}

/** The one friendly closed state. */
export function ConnectClosed() {
  return (
    <main className={styles.screen} data-variant="closed">
      <div className={styles.stack}>
        <Masthead eyebrow={CONNECT.eyebrow} title={SENT.closedTitle} lede={SENT.closedBody} />
      </div>
    </main>
  );
}
