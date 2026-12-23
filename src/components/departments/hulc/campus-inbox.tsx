"use client";

/**
 * The campus inbox (HulcInbox): new people waiting for someone to follow them up.
 * Captains AND core team see it. What a viewer can do comes from the server's
 * viewer.canAssignOthers:
 *   - true (captains, national admins, FFSA admins): one-tap "Assign <suggested>" and
 *     "Choose" (the owner chooser). Under-18s only go to captains.
 *   - false (core team): "Take <first name>" assigns the person to themselves ("me").
 *     Under-18s are a captain's call: no action.
 * After an assign, the banner has Undo (POST people/:id/unassign): the viewer is either an
 * assigner or the new owner, both of whom may unassign; the server decides.
 * "Asked to be contacted again" rows have Confirm (captains and above), with a required reason.
 */
import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import type { HulcInboxPerson, HulcOwnerOption, HulcReconnectRequest } from "@/lib/hulc/contract";
import { HULC_DEFAULT_OVERDUE_HOURS, isInboxOverdue48h, safeWhatsAppHref, type HulcInboxPersonWave4, type HulcInboxWave4 } from "./wave4-types";
import { COMMON, INBOX, ROLE_LABEL } from "./copy";
import { HULC_REASON_MAX, reasonFieldError, reasonServerCode } from "./connect-validate";
import type { ErrorContext, HulcUiCode } from "./errors";
import { dayAndTime, firstNameOf } from "./format";
import { personHref } from "./hrefs";
import { OwnerChooser, ownerLoadLabel } from "./owner-chooser";
import { ErrorBanner, Masthead, Pill, Sheet, TextField, Tile, cx } from "./parts";
import { eligibleOwners, isOwnerFull } from "./roles";
import styles from "./hulc.module.css";

export type CampusInboxState = "loading" | "ready" | "error";

export interface AssignedBanner {
  personId: string;
  personName: string;
  /** Null when the viewer took the person themselves. */
  ownerName: string | null;
  /** Set once Undo worked: the banner says they're back in the inbox. */
  undone?: boolean;
}

export const RECONNECT_REASON_MAX = HULC_REASON_MAX;

/** Resolves to an error code, or null when confirmed. */
export type ConfirmReconnect = (request: HulcReconnectRequest, reason: string) => Promise<HulcUiCode | null>;

export interface CampusInboxProps {
  state: CampusInboxState;
  inbox: HulcInboxWave4 | null;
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
  /** Undo the last assign (the banner's button). */
  onUndo?: () => void;
  undoing?: boolean;
  /** Captains and above: confirm a reconnect request with a reason. */
  onConfirmReconnect?: ConfirmReconnect;
  /** "<name> can be followed up again." after a confirm. */
  reconnectNotice?: string | null;
}

/**
 * Opted-out people who sent a card again and said yes. Only for captains / national admins,
 * and only when there is someone in it: no empty heading. Each row has Confirm (reason
 * required) when `onConfirm` is given.
 *
 * A confirm that answers 404 (`onConfirm` resolves "not_found") closes the sheet and leaves the
 * row in place with "This one is no longer available." beside it (no button), while the parent
 * refreshes the list. The row stays until this screen is left, so the note is seen.
 */
export function ReconnectRequests({
  requests,
  onConfirm,
}: {
  requests: readonly HulcReconnectRequest[];
  onConfirm?: ConfirmReconnect;
}) {
  const [confirming, setConfirming] = useState<HulcReconnectRequest | null>(null);
  const [gone, setGone] = useState<readonly HulcReconnectRequest[]>([]);
  const goneIds = new Set(gone.map((r) => r.id));
  const rows = [...requests, ...gone.filter((r) => !requests.some((q) => q.id === r.id))];
  if (rows.length === 0) return null;
  return (
    <section className={styles.stackTight} aria-labelledby="hulc-reconnect" data-testid="reconnect-requests">
      <h3 id="hulc-reconnect" className={styles.sectionTitle}>
        {INBOX.reconnectTitle}
      </h3>
      <p className={styles.hint}>{INBOX.reconnectBody}</p>
      <ul className={styles.list}>
        {rows.map((request) => (
          <li key={request.id} className={styles.row} data-reconnect={request.id}>
            <span className={styles.rowMain}>
              {goneIds.has(request.id) ? (
                <span className={styles.rowName}>{request.displayName}</span>
              ) : (
                <Link className={styles.rowName} href={personHref(request.personId)}>
                  {request.displayName}
                </Link>
              )}
              <span className={styles.rowMeta}>{INBOX.reconnectAsked(dayAndTime(request.requestedAt))}</span>
            </span>
            <span className={styles.rowSide}>
              {goneIds.has(request.id) ? (
                <span className={styles.muted} role="status" data-testid="no-longer-available">
                  {COMMON.noLongerAvailable}
                </span>
              ) : onConfirm ? (
                <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setConfirming(request)}>
                  {INBOX.reconnectConfirm}
                </button>
              ) : (
                <Pill tone="missing">{COMMON.optedOut}</Pill>
              )}
            </span>
          </li>
        ))}
      </ul>
      {confirming && onConfirm ? (
        <ConfirmReconnectSheet
          request={confirming}
          onClose={() => setConfirming(null)}
          onConfirm={async (reason) => {
            const request = confirming;
            const code = await onConfirm(request, reason);
            if (code === "not_found") {
              setGone((current) => [...current.filter((r) => r.id !== request.id), request]);
              setConfirming(null);
              return null;
            }
            if (!code) setConfirming(null);
            return code;
          }}
        />
      ) : null}
    </section>
  );
}

function ConfirmReconnectSheet({
  request,
  onClose,
  onConfirm,
}: {
  request: HulcReconnectRequest;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<HulcUiCode | null>;
}) {
  const uid = useId();
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<HulcUiCode | undefined>(undefined);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    // Checked here first (blank or over 500): never sent for the server to refuse.
    const invalid = reasonFieldError(reason);
    if (invalid) return setFieldError(invalid);
    setFieldError(undefined);
    setErrorCode(null);
    setSaving(true);
    const code = await onConfirm(reason.trim());
    setSaving(false);
    if (!code) return;
    const shown = reasonServerCode(code);
    // A server 400 invalid_input is about the reason: show it under the field.
    if (shown === "check_reason") setFieldError(shown);
    else setErrorCode(shown);
  }

  return (
    <Sheet title={INBOX.reconnectConfirmTitle(request.displayName)} onClose={onClose}>
      <form className={styles.stack} onSubmit={(e) => void submit(e)} noValidate data-testid="confirm-reconnect">
        <p className={styles.muted}>{INBOX.reconnectConfirmBody}</p>
        <TextField
          id={`${uid}-reason`}
          label={INBOX.reconnectReason}
          multiline
          maxLength={RECONNECT_REASON_MAX}
          value={reason}
          onChange={setReason}
          errorCode={fieldError}
        />
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <button type="submit" className={styles.primary} disabled={saving}>
          {saving ? INBOX.reconnectConfirming : INBOX.reconnectConfirm}
        </button>
      </form>
    </Sheet>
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
  onUndo,
  undoing = false,
  onConfirmReconnect,
  reconnectNotice,
}: CampusInboxProps) {
  const [choosing, setChoosing] = useState<HulcInboxPerson | null>(null);
  const people: readonly HulcInboxPersonWave4[] = inbox?.people ?? [];
  const overdueThreshold = inbox?.overdueAfterHours ?? HULC_DEFAULT_OVERDUE_HOURS;
  const assigner = inbox?.viewer.canAssignOthers === true;
  // S5: same 48h threshold as the "Over 48h" pills and PR #895's isOverdue48h.
  const over48 = people.filter((p) => isInboxOverdue48h(p, overdueThreshold)).length;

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
          <Tile value={over48} label={INBOX.over48hTile} alert={over48 > 0} />
        </div>
      ) : null}

      {assigned ? (
        <div className={cx(styles.banner, styles.bannerGood)} role="status" data-testid="assigned">
          {assigned.undone
            ? INBOX.undone(assigned.personName)
            : assigned.ownerName
              ? INBOX.assignedBanner(assigned.personName, assigned.ownerName)
              : INBOX.takenBanner(assigned.personName)}
          {!assigned.undone && onUndo ? (
            <>
              {" "}
              <button type="button" className={styles.link} disabled={undoing} onClick={onUndo} data-testid="undo-assign">
                {undoing ? INBOX.undoing : INBOX.undo}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {reconnectNotice ? (
        <p className={cx(styles.banner, styles.bannerGood)} role="status" data-testid="reconnect-confirmed">
          {reconnectNotice}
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
                  <span className={styles.pills}>
                    {isInboxOverdue48h(person, overdueThreshold) ? (
                      <Pill tone="overdue">{INBOX.over48h}</Pill>
                    ) : null}
                    {person.isMinor ? <Pill>{COMMON.captainOnly}</Pill> : null}
                  </span>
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
                    {!person.isMinor && safeWhatsAppHref(person.whatsappTemplate?.url) ? (
                      <a
                        className={styles.secondary}
                        href={safeWhatsAppHref(person.whatsappTemplate?.url) ?? undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="inbox-whatsapp"
                      >
                        {INBOX.whatsappQuick}
                      </a>
                    ) : null}
                  </div>
                ) : canTake ? (
                  <div className={styles.buttonRow}>
                    <button type="button" className={styles.primary} disabled={busy} onClick={() => onAssign(person, "me")}>
                      {INBOX.take(firstNameOf(person.displayName))}
                    </button>
                    {safeWhatsAppHref(person.whatsappTemplate?.url) ? (
                      <a
                        className={styles.secondary}
                        href={safeWhatsAppHref(person.whatsappTemplate?.url) ?? undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="inbox-whatsapp"
                      >
                        {INBOX.whatsappQuick}
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })
        : null}

      {showReconnect && state === "ready" && inbox ? (
        <ReconnectRequests requests={inbox.reconnectRequests ?? []} onConfirm={onConfirmReconnect} />
      ) : null}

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
