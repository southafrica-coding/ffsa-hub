"use client";

/**
 * The campus inbox (HulcInbox): new people waiting for someone to follow them up.
 * Captains AND core team see it. What a viewer can do comes from the server's
 * viewer.canAssignOthers:
 *   - true (captains, national admins, FFSA admins): one-tap "Assign <suggested>" and
 *     "Choose" (the owner chooser). Under-18s only go to captains.
 *   - false (core team): "Take <first name>" assigns the person to themselves ("me").
 *     Under-18s are a captain's call: no action.
 */
import Link from "next/link";
import { useState } from "react";
import type { HulcInbox, HulcInboxPerson, HulcOwnerOption, HulcReconnectRequest } from "@/lib/hulc/contract";
import { COMMON, INBOX, ROLE_LABEL } from "./copy";
import type { ErrorContext } from "./errors";
import { dayAndTime, firstNameOf } from "./format";
import { personHref } from "./hrefs";
import { OwnerChooser, ownerLoadLabel } from "./owner-chooser";
import { ErrorBanner, Masthead, Pill, Tile, cx } from "./parts";
import { eligibleOwners, isOwnerFull } from "./roles";
import styles from "./hulc.module.css";

export type CampusInboxState = "loading" | "ready" | "error";

export interface AssignedBanner {
  personName: string;
  /** Null when the viewer took the person themselves. */
  ownerName: string | null;
}

export interface CampusInboxProps {
  state: CampusInboxState;
  inbox: HulcInbox | null;
  assigned?: AssignedBanner | null;
  /** The person whose assign is in flight: their buttons are disabled. */
  busyPersonId?: string | null;
  errorCode?: unknown;
  /** Words for the error copy (e.g. the owner's name for owner_at_cap). */
  errorContext?: ErrorContext;
  onAssign: (person: HulcInboxPerson, owner: HulcOwnerOption | "me") => void;
  onRetry?: () => void;
  /** Captains and national admins (canSeeReconnectRequests). Core team: false, never shown. */
  showReconnect?: boolean;
}

/**
 * Opted-out people who sent a card again and said yes. Only for captains / national admins,
 * and only when there is someone in it: no empty heading.
 */
export function ReconnectRequests({ requests }: { requests: readonly HulcReconnectRequest[] }) {
  if (requests.length === 0) return null;
  return (
    <section className={styles.stackTight} aria-labelledby="hulc-reconnect" data-testid="reconnect-requests">
      <h3 id="hulc-reconnect" className={styles.sectionTitle}>
        {INBOX.reconnectTitle}
      </h3>
      <p className={styles.hint}>{INBOX.reconnectBody}</p>
      <ul className={styles.list}>
        {requests.map((request) => (
          <li key={request.id}>
            <Link className={styles.row} href={personHref(request.personId)} data-reconnect={request.id}>
              <span className={styles.rowMain}>
                <span className={styles.rowName}>{request.displayName}</span>
                <span className={styles.rowMeta}>{INBOX.reconnectAsked(dayAndTime(request.requestedAt))}</span>
              </span>
              <span className={styles.rowSide}>
                <Pill tone="missing">{COMMON.optedOut}</Pill>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The suggested owner can be assigned in one tap: not Full, and a captain for an under-18. */
export function canQuickAssign(person: Pick<HulcInboxPerson, "suggested" | "isMinor">): boolean {
  const owner = person.suggested;
  if (!owner || isOwnerFull(owner)) return false;
  return eligibleOwners([owner], person.isMinor).length === 1;
}

export function CampusInbox({
  state,
  inbox,
  assigned,
  busyPersonId,
  errorCode,
  errorContext,
  onAssign,
  onRetry,
  showReconnect = false,
}: CampusInboxProps) {
  const [choosing, setChoosing] = useState<HulcInboxPerson | null>(null);
  const people = inbox?.people ?? [];
  const assigner = inbox?.viewer.canAssignOthers === true;
  const over24 = people.filter((p) => p.waitingHours >= 24).length;

  return (
    <section className={styles.stack} aria-busy={state === "loading" || undefined} data-testid="campus-inbox">
      <Masthead
        eyebrow={inbox ? INBOX.eyebrow(inbox.campusName) : INBOX.eyebrowPlain}
        title={INBOX.title}
        level={2}
      />

      {inbox ? (
        <div className={cx(styles.tiles, styles.tilesTwo)}>
          <Tile value={people.length} label={INBOX.waiting} />
          <Tile value={over24} label={INBOX.over24h} alert={over24 > 0} />
        </div>
      ) : null}

      {assigned ? (
        <p className={cx(styles.banner, styles.bannerGood)} role="status" data-testid="assigned">
          {assigned.ownerName ? INBOX.assignedBanner(assigned.personName, assigned.ownerName) : INBOX.takenBanner(assigned.personName)}
        </p>
      ) : null}

      {errorCode ? <ErrorBanner code={errorCode} ctx={errorContext} onRetry={state === "error" ? onRetry : undefined} /> : null}

      {state === "loading" ? (
        <>
          <p className={styles.visuallyHidden} role="status">
            {COMMON.loading}
          </p>
          {[0, 1, 2].map((i) => (
            <div key={i} className={styles.skeleton} />
          ))}
        </>
      ) : null}

      {state === "ready" && inbox && people.length === 0 ? (
        <div className={styles.empty}>
          <h3 className={styles.sectionTitle}>{INBOX.emptyTitle}</h3>
          <p className={styles.muted}>{INBOX.emptyBody}</p>
        </div>
      ) : null}

      {state !== "loading"
        ? people.map((person) => {
            const busy = busyPersonId === person.id;
            const quick = assigner && canQuickAssign(person);
            const canTake = !assigner && !person.isMinor;
            return (
              <article key={person.id} className={styles.inboxCard} data-person={person.id}>
                <div className={styles.inboxHead}>
                  <div className={styles.rowMain}>
                    <Link className={styles.rowName} href={personHref(person.id)}>
                      {person.displayName}
                    </Link>
                    <span className={styles.rowMeta}>
                      {person.summary ? `${person.summary} · ` : ""}
                      {INBOX.waited(person.waitingHours)}
                    </span>
                  </div>
                  {person.isMinor ? <Pill>{COMMON.captainOnly}</Pill> : null}
                </div>

                {person.isMinor ? <p className={styles.hint}>{INBOX.under18Note}</p> : null}

                {quick && person.suggested ? (
                  <div className={styles.suggestion}>
                    <span className={styles.label}>{INBOX.suggested}</span>
                    <span>
                      {person.suggested.name} · {ROLE_LABEL[person.suggested.role]} · {ownerLoadLabel(person.suggested)}
                    </span>
                  </div>
                ) : null}

                {assigner ? (
                  <div className={styles.buttonRow}>
                    {quick && person.suggested ? (
                      <button
                        type="button"
                        className={styles.primary}
                        disabled={busy}
                        onClick={() => onAssign(person, person.suggested!)}
                      >
                        {INBOX.assign(person.suggested.name)}
                      </button>
                    ) : null}
                    <button type="button" className={styles.secondary} disabled={busy} onClick={() => setChoosing(person)}>
                      {INBOX.choose}
                    </button>
                  </div>
                ) : canTake ? (
                  <button type="button" className={styles.primary} disabled={busy} onClick={() => onAssign(person, "me")}>
                    {INBOX.take(firstNameOf(person.displayName))}
                  </button>
                ) : null}
              </article>
            );
          })
        : null}

      {showReconnect && state === "ready" && inbox ? <ReconnectRequests requests={inbox.reconnectRequests ?? []} /> : null}

      {choosing && inbox ? (
        <OwnerChooser
          personName={choosing.displayName}
          options={inbox.owners}
          isMinor={choosing.isMinor}
          viewerUserId={inbox.viewer.userId}
          onClose={() => setChoosing(null)}
          onPick={(owner) => {
            onAssign(choosing, owner);
            setChoosing(null);
          }}
        />
      ) : null}
    </section>
  );
}
