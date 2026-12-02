"use client";

/**
 * The signed-in Follow-up home, role-aware:
 *   - inbox roles (captain, core team, national admin) and FFSA admins: the campus inbox
 *     (GET inbox, POST people/:id/assign);
 *   - people who run nights (host, captain, national admin, FFSA admin): their open,
 *     scheduled and not-yet-closed nights (GET nights), each linking to the night page;
 *   - captains and above: a link to Team and invites (GET / POST roles).
 * Inbox rows link to the person screen (GET people/:id).
 *
 * NOT WIRED (no endpoint in phase 1): the core team "my people" home (core-home.tsx).
 * Nothing here fakes it.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { HULC_FOLLOW_UP_HREF, type HulcInbox, type HulcInboxPerson, type HulcNightSummary, type HulcOwnerOption } from "@/lib/hulc/contract";
import { AccessLost, useHulcAccess } from "./access";
import { createHulcApi, type HulcApi } from "./api";
import { CampusInbox, type AssignedBanner, type CampusInboxState } from "./campus-inbox";
import { COMMON, HOME, INBOX } from "./copy";
import type { ErrorContext, HulcUiCode } from "./errors";
import { nightLabel, shortTime } from "./format";
import { nightHref, teamHref } from "./hrefs";
import { ErrorBanner, Masthead, Pill } from "./parts";
import type { ClearFn } from "./session-binding";
import styles from "./hulc.module.css";

export { nightHref };

type Api = Pick<HulcApi, "getInbox" | "assign" | "listNights">;

export interface FollowUpHomeProps {
  showInbox: boolean;
  showNights: boolean;
  /** Captains and above: the Team and invites link. */
  showTeam?: boolean;
  /** Captains and national admins: "Asked to be contacted again" (canSeeReconnectRequests). */
  showReconnect?: boolean;
  /** ?campusId= from the URL, for viewers whose inbox covers more than one campus. */
  campusId?: string | null;
  /** Injected in tests and the harness. */
  api?: Api;
  /** Injected in tests: what runs when access is lost (defaults to clearHulcData). */
  clear?: ClearFn;
}

/** Open first, then ended (needs closing), then scheduled; soonest first within each. */
export function activeNights(nights: readonly HulcNightSummary[]): HulcNightSummary[] {
  const order = { open: 0, ended: 1, scheduled: 2, closed: 3 } as const;
  return nights
    .filter((n) => n.status !== "closed")
    .sort((a, b) => order[a.status] - order[b.status] || Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

export function FollowUpHome({
  showInbox,
  showNights,
  showTeam = false,
  showReconnect = false,
  campusId = null,
  api: injected,
  clear,
}: FollowUpHomeProps) {
  const { api, accessLost } = useHulcAccess<Api>(injected, () => createHulcApi(), { clear });
  const [nights, setNights] = useState<HulcNightSummary[] | null>(null);
  const [nightsError, setNightsError] = useState<HulcUiCode | null>(null);

  const loadNights = useCallback(async () => {
    setNightsError(null);
    const result = await api.listNights();
    if (result.ok) setNights(result.data);
    else setNightsError(result.code);
  }, [api]);

  useEffect(() => {
    if (showNights || showInbox) void loadNights();
  }, [showNights, showInbox, loadNights]);

  // Campuses the viewer can see a night for: the only campus names the contract gives us.
  const campusChoices = uniqueCampuses(nights ?? []);

  if (accessLost) return <AccessLost />;

  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={HOME.eyebrow} title={HOME.title} />
        {!showInbox && !showNights ? (
          <div className={styles.empty}>
            <h2 className={styles.sectionTitle}>{HOME.nothingTitle}</h2>
            <p className={styles.muted}>{HOME.nothingBody}</p>
          </div>
        ) : null}
        {showInbox ? (
          <InboxSection api={api} campusId={campusId} campusChoices={campusChoices} showReconnect={showReconnect} />
        ) : null}
        {showNights ? (
          <NightsSection nights={nights} errorCode={nightsError} onRetry={() => void loadNights()} />
        ) : null}
        {showTeam ? (
          <Link className={styles.secondary} href={teamHref(campusId)} data-testid="team-link">
            {HOME.team}
          </Link>
        ) : null}
      </div>
    </main>
  );
}

function uniqueCampuses(nights: readonly HulcNightSummary[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const night of nights) if (!seen.has(night.campusId)) seen.set(night.campusId, night.campusName);
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

function InboxSection({
  api,
  campusId,
  campusChoices,
  showReconnect,
}: {
  api: Api;
  campusId: string | null;
  campusChoices: { id: string; name: string }[];
  showReconnect: boolean;
}) {
  const [state, setState] = useState<CampusInboxState | "pick_campus">("loading");
  const [inbox, setInbox] = useState<HulcInbox | null>(null);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [errorContext, setErrorContext] = useState<ErrorContext | undefined>(undefined);
  const [assigned, setAssigned] = useState<AssignedBanner | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    setErrorCode(null);
    const result = await api.getInbox(campusId);
    if (result.ok) {
      setInbox(result.data);
      return setState("ready");
    }
    // Leaving campusId out only works when the viewer's inbox covers exactly one campus.
    if (!campusId && result.code === "invalid_input" && result.fieldKeys?.includes("campusId")) return setState("pick_campus");
    setErrorCode(result.code);
    setState("error");
  }, [api, campusId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function assign(person: HulcInboxPerson, owner: HulcOwnerOption | "me") {
    if (busy) return;
    setBusy(person.id);
    setErrorCode(null);
    setAssigned(null);
    const result = await api.assign(person.id, { ownerUserId: owner === "me" ? "me" : owner.userId });
    setBusy(null);
    if (result.ok) {
      setInbox((current) => (current ? { ...current, people: current.people.filter((p) => p.id !== person.id) } : current));
      setAssigned({ personName: person.displayName, ownerName: owner === "me" ? null : owner.name });
      return;
    }
    setErrorContext(owner === "me" ? { self: true } : { ownerName: owner.name });
    setErrorCode(result.code);
    // The list is out of date: someone else took them, or they can't be contacted now.
    if (result.code === "already_owned" || result.code === "person_not_contactable" || result.code === "not_found") {
      const fresh = await api.getInbox(campusId);
      if (fresh.ok) setInbox(fresh.data);
    }
  }

  if (state === "pick_campus") {
    return (
      <section className={styles.stack} data-testid="pick-campus">
        <Masthead eyebrow={INBOX.eyebrowPlain} title={INBOX.pickCampusTitle} level={2} />
        {campusChoices.length > 0 ? (
          <>
            <p className={styles.muted}>{INBOX.pickCampusBody}</p>
            <ul className={styles.navList}>
              {campusChoices.map((campus) => (
                <li key={campus.id}>
                  <Link className={styles.secondary} href={`${HULC_FOLLOW_UP_HREF}?campusId=${encodeURIComponent(campus.id)}`}>
                    {campus.name}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={styles.muted}>{INBOX.pickCampusNone}</p>
        )}
      </section>
    );
  }

  return (
    <CampusInbox
      state={state}
      inbox={inbox}
      assigned={assigned}
      busyPersonId={busy}
      errorCode={errorCode ?? undefined}
      errorContext={errorContext}
      onAssign={(person, owner) => void assign(person, owner)}
      onRetry={() => void load()}
      showReconnect={showReconnect}
    />
  );
}

// ---------------------------------------------------------------------------
// Nights
// ---------------------------------------------------------------------------

const STATUS_PILL = {
  open: { label: HOME.nightOpen, tone: "today" },
  ended: { label: HOME.nightEnded, tone: "overdue" },
  scheduled: { label: HOME.nightScheduled, tone: "muted" },
} as const;

function NightsSection({
  nights,
  errorCode,
  onRetry,
}: {
  nights: HulcNightSummary[] | null;
  errorCode: HulcUiCode | null;
  onRetry: () => void;
}) {
  const list = activeNights(nights ?? []);
  return (
    <section className={styles.stackTight} aria-labelledby="hulc-nights" data-testid="nights">
      <h2 id="hulc-nights" className={styles.sectionTitle}>
        {HOME.nightsTitle}
      </h2>
      {errorCode ? <ErrorBanner code={errorCode} onRetry={onRetry} /> : null}
      {!nights && !errorCode ? (
        <>
          <p className={styles.visuallyHidden} role="status">
            {COMMON.loading}
          </p>
          <div className={styles.skeleton} />
        </>
      ) : null}
      {nights && list.length === 0 ? <p className={styles.muted}>{HOME.nightsEmpty}</p> : null}
      {list.length > 0 ? (
        <ul className={styles.list}>
          {list.map((night) => {
            const pill = night.status === "closed" ? null : STATUS_PILL[night.status];
            return (
              <li key={night.id}>
                <Link className={styles.row} href={nightHref(night.id)} data-night={night.id}>
                  <span className={styles.rowMain}>
                    <span className={styles.rowName}>{nightLabel(night)}</span>
                    <span className={styles.rowMeta}>
                      {night.campusName} · {shortTime(night.startsAt)}
                      {night.location ? ` · ${night.location}` : ""}
                    </span>
                  </span>
                  {pill ? (
                    <span className={styles.rowSide}>
                      <Pill tone={pill.tone}>{pill.label}</Pill>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
