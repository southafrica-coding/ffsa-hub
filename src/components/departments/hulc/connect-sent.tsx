"use client";

/**
 * After the connect card: the thank-you, the queued state (saved on this phone, sends when
 * there is signal), and the one closed state (every 404 card_closed, any link that isn't a
 * card, and a deployment with no Turnstile site key). There is deliberately no Instagram
 * button or slot.
 */
import { CONNECT, SENT } from "./copy";
import { Masthead } from "./parts";
import styles from "./hulc.module.css";
import type { ThisWeekItem } from "./view-models";

export interface ConnectSentProps {
  /** The first name they typed on the card, for "Thank you, Lerato." */
  firstName?: string | null;
  /** They said they're under 18: no WhatsApp promise. */
  under18?: boolean;
  /** "Save The Hub" / add to home screen. Hidden when not given (e.g. already installed). */
  onSaveHub?: () => void;
  /** NOT IN CONTRACT YET: nothing returns the campus's week for a token. Hidden when not given. */
  thisWeek?: ThisWeekItem[];
}

export function ConnectSent({ firstName, under18, onSaveHub, thisWeek }: ConnectSentProps) {
  return (
    <main className={styles.screen} data-variant="sent">
      <div className={styles.stack}>
        <Masthead eyebrow={SENT.eyebrow} title={SENT.title(firstName)} />
        <p className={styles.lede}>{under18 ? SENT.bodyUnder18 : SENT.body}</p>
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

/** The one friendly closed state (also when this deployment has no Turnstile site key). */
export function ConnectClosed() {
  return (
    <main className={styles.screen} data-variant="closed">
      <div className={styles.stack}>
        <Masthead eyebrow={CONNECT.eyebrow()} title={SENT.closedTitle} lede={SENT.closedBody} />
      </div>
    </main>
  );
}

/**
 * The card is saved on this phone (no signal) and sends by itself. `failed`: the queued card
 * was refused for good, or waited more than a day; it was deleted, so they fill it in again.
 * Nothing typed is shown here except the first name.
 */
export function ConnectQueued({ firstName, failed = false, onAgain }: { firstName?: string | null; failed?: boolean; onAgain?: () => void }) {
  if (failed) {
    return (
      <main className={styles.screen} data-variant="queued-failed">
        <div className={styles.stack}>
          <Masthead eyebrow={CONNECT.eyebrow()} title={SENT.queuedFailedTitle} lede={SENT.queuedFailedBody} />
          {onAgain ? (
            <button type="button" className={styles.primary} onClick={onAgain}>
              {SENT.queuedFailedAgain}
            </button>
          ) : null}
        </div>
      </main>
    );
  }
  return (
    <main className={styles.screen} data-variant="queued">
      <div className={styles.stack}>
        <Masthead eyebrow={SENT.queuedEyebrow} title={SENT.queuedTitle(firstName)} />
        <p className={styles.lede} role="status">
          {SENT.queuedBody}
        </p>
      </div>
    </main>
  );
}
