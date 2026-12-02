"use client";

/**
 * The host's night: five counters (HulcCounts), sync status from the outbox, tonight's added
 * people (first names only), and the night's actions. A tap calls onTap with +1 or -1; the
 * parent shows the new number at once and sends the delta live (or, with no signal, queues
 * the shown number in the outbox).
 *
 * There is no "Show QR" button: the contract gives the host no card token for the night.
 */
import Link from "next/link";
import { HULC_COUNT_KINDS, type HulcCountKind, type HulcCounts, type HulcNightDetail, type HulcNightGuest } from "@/lib/hulc/contract";
import { COUNTER_LABEL, HOST, SOURCE_LABEL, STAGE_LABEL } from "./copy";
import { hulcErrorMessage } from "./errors";
import { nightLabel, shortTime } from "./format";
import { personHref } from "./hrefs";
import type { DroppedItem } from "./outbox";
import { ErrorBanner, Masthead, Pill, Tile, cx } from "./parts";
import styles from "./hulc.module.css";

/**
 * One row of tonight's people. First name only (contract HulcNightGuest). A row with no
 * personId / stage is a match the host can't see: the typed first name only, with no link and
 * no stage chip.
 */
export function GuestRow({ guest }: { guest: HulcNightGuest }) {
  const meta = `${SOURCE_LABEL[guest.source] ?? ""} · ${shortTime(guest.capturedAt)}`;
  const name = guest.personId ? (
    <Link className={styles.rowName} href={personHref(guest.personId)}>
      {guest.firstName}
    </Link>
  ) : (
    <span className={styles.rowName}>{guest.firstName}</span>
  );
  return (
    <li className={styles.row} data-guest={guest.personId ?? "typed"}>
      <span className={styles.rowMain}>
        {name}
        <span className={styles.rowMeta}>{meta}</span>
      </span>
      {guest.personId && guest.stage ? (
        <span className={styles.rowSide} data-testid="guest-stage">
          <Pill tone="muted">{STAGE_LABEL[guest.stage]}</Pill>
        </span>
      ) : null}
    </li>
  );
}

/**
 * One saved change that won't be sent: what it was (a counter and by how much, or "A guest":
 * never a name or number), whether it was another night, and why, by code.
 */
export function FailureRow({
  failure,
  thisNight,
  onDismiss,
}: {
  failure: DroppedItem;
  thisNight: boolean;
  onDismiss?: (id: string) => void;
}) {
  const what =
    failure.kind === "counter" && failure.counterKind && typeof failure.delta === "number"
      ? HOST.failureCounter(COUNTER_LABEL[failure.counterKind], failure.delta)
      : HOST.failureGuest;
  const meta = thisNight ? hulcErrorMessage(failure.code) : `${HOST.failureOtherNight} · ${hulcErrorMessage(failure.code)}`;
  return (
    <li className={styles.row} data-failure={failure.id}>
      <span className={styles.rowMain}>
        <span className={styles.rowName}>{what}</span>
        <span className={styles.rowMeta}>{meta}</span>
      </span>
      {onDismiss ? (
        <span className={styles.rowSide}>
          <button type="button" className={styles.link} aria-label={HOST.dismissLabel(what)} onClick={() => onDismiss(failure.id)}>
            {HOST.dismiss}
          </button>
        </span>
      ) : null}
    </li>
  );
}

export interface HostCounterProps {
  night: Pick<HulcNightDetail, "title" | "nightTypeName" | "startsAt" | "campusName" | "status" | "added">;
  /** What the screen shows: the server's counts with any newer local taps on top. */
  counts: HulcCounts;
  /** From useOutboxCount. */
  pendingCount: number;
  /** Live taps refused for good (e.g. night_closed). */
  failedCount?: number;
  /** Saved changes the server refused for good, or that expired: every night, not only this one. */
  failures?: readonly DroppedItem[];
  /** This night, so a failure from another night can say so. */
  nightId?: string;
  onDismissFailure?: (id: string) => void;
  online: boolean;
  /** Tonight's added people (GET nights/:id/guests). Null while loading or when it failed. */
  guests?: HulcNightGuest[] | null;
  guestsErrorCode?: unknown;
  onRetryGuests?: () => void;
  onTap: (kind: HulcCountKind, delta: 1 | -1) => void;
  onAddGuest: () => void;
  onFinish: () => void;
}

export function HostCounter({
  night,
  counts,
  pendingCount,
  failedCount = 0,
  failures = [],
  nightId,
  onDismissFailure,
  online,
  guests = null,
  guestsErrorCode,
  onRetryGuests,
  onTap,
  onAddGuest,
  onFinish,
}: HostCounterProps) {
  const pending = pendingCount > 0;
  const closed = night.status === "closed";
  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={HOST.eyebrow(nightLabel(night))} title={HOST.title} />
        <div className={styles.campusTile}>{night.campusName}</div>

        {closed ? (
          <p className={styles.banner} role="status" data-testid="closed-banner">
            {HOST.closedBanner}
          </p>
        ) : null}

        {pending && !online ? (
          <p className={cx(styles.banner, styles.bannerWarn)} role="status" data-testid="offline-banner">
            {HOST.offlineBanner(pendingCount)}
          </p>
        ) : null}

        {failedCount + failures.length > 0 ? (
          <p className={cx(styles.banner, styles.bannerDanger)} role="alert" data-testid="failed-banner">
            {HOST.failedBanner(failedCount + failures.length)}
          </p>
        ) : null}

        {failures.length > 0 ? (
          <section className={styles.stackTight} aria-labelledby="hulc-failures" data-testid="failures">
            <h2 id="hulc-failures" className={styles.sectionTitle}>
              {HOST.failuresTitle}
            </h2>
            <ul className={styles.list}>
              {failures.map((failure) => (
                <FailureRow key={failure.id} failure={failure} thisNight={failure.nightId === nightId} onDismiss={onDismissFailure} />
              ))}
            </ul>
          </section>
        ) : null}

        {!closed ? (
          <p className={styles.statusLine} role="status" aria-live="polite">
            <span className={cx(styles.dot, pending && styles.dotPending)} aria-hidden="true" />
            {pending ? HOST.waiting(pendingCount) : HOST.allSaved}
          </p>
        ) : null}

        <div className={styles.counters}>
          {HULC_COUNT_KINDS.map((kind) => {
            const label = COUNTER_LABEL[kind];
            const value = counts[kind] ?? 0;
            return (
              <div key={kind} className={cx(styles.counter, kind === "in_room" && styles.counterHot)} data-counter={kind}>
                <span className={styles.counterLabel}>{label}</span>
                <button
                  type="button"
                  className={styles.counterButton}
                  aria-label={HOST.minus(label)}
                  disabled={closed || value <= 0}
                  onClick={() => onTap(kind, -1)}
                >
                  −
                </button>
                <output className={styles.counterNum} aria-label={`${label}: ${value}`}>
                  {value}
                </output>
                <button
                  type="button"
                  className={styles.counterButton}
                  aria-label={HOST.plus(label)}
                  disabled={closed}
                  onClick={() => onTap(kind, 1)}
                >
                  +
                </button>
              </div>
            );
          })}
        </div>

        {closed ? (
          <section className={styles.stackTight} aria-label={HOST.addedTitle}>
            <h2 className={styles.sectionTitle}>{HOST.addedTitle}</h2>
            <div className={styles.tiles}>
              <Tile value={night.added.total} label={HOST.addedTotal} />
              <Tile value={night.added.connectCard} label={HOST.addedCard} />
              <Tile value={night.added.hostAdded} label={HOST.addedHost} />
            </div>
          </section>
        ) : (
          <>
            <button type="button" className={styles.secondary} onClick={onAddGuest}>
              {HOST.addGuest}
            </button>
            <button type="button" className={styles.primary} onClick={onFinish}>
              {HOST.finish}
            </button>
          </>
        )}

        <section className={styles.stackTight} aria-labelledby="hulc-guests" data-testid="guests">
          <h2 id="hulc-guests" className={styles.sectionTitle}>
            {HOST.guestsTitle}
          </h2>
          {guestsErrorCode ? <ErrorBanner code={guestsErrorCode} onRetry={onRetryGuests} /> : null}
          {guests && guests.length === 0 ? <p className={styles.muted}>{HOST.guestsEmpty}</p> : null}
          {guests && guests.length > 0 ? (
            <>
              <ul className={styles.list}>
                {guests.map((guest, i) => (
                  <GuestRow key={guest.personId ?? `typed-${guest.capturedAt}-${i}`} guest={guest} />
                ))}
              </ul>
              <p className={styles.hint}>{HOST.guestsNote}</p>
            </>
          ) : null}
        </section>
      </div>
    </main>
  );
}
