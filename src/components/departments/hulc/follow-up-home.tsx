"use client";

/**
 * The signed-in Follow-up home, role-aware. GET campuses (never agreement-gated) says which
 * campuses the viewer has and what they can do on each; everything is gated on that `can`:
 *   - your people (GET my-people) for anyone who follows people up (core team, captains,
 *     helpers, national admins);
 *   - the campus inbox (GET inbox, POST people/:id/assign, POST people/:id/unassign for Undo)
 *     for campuses with can.inbox, with a campus chooser when there is more than one; assign
 *     buttons need can.assign; "Asked to be contacted again" with Confirm (POST
 *     reconnect-requests/:id/confirm) for can.assign campuses;
 *   - "Set up a night" (GET night-types, POST nights) for campuses with can.createNight;
 *   - the nights the viewer runs (GET nights), each linking to the night page;
 *   - Team and invites for anyone with can.manageTeam somewhere.
 * The server page's booleans (showInbox, showNights, showTeam, showReconnect) only decide what
 * is tried at all; the server checks every call again.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  HulcCampusOption,
  HulcCreateNightBody,
  HulcInbox,
  HulcInboxPerson,
  HulcMyPerson,
  HulcNightSummary,
  HulcNightTypeOption,
  HulcOwnerOption,
  HulcReconnectRequest,
  HulcRole,
} from "@/lib/hulc/contract";
import { AccessLost, useHulcAccess } from "./access";
import { createHulcApi, type HulcApi } from "./api";
import { CampusInbox, type AssignedBanner, type CampusInboxState } from "./campus-inbox";
import { COMMON, HOME, INBOX } from "./copy";
import { CoreHome } from "./core-home";
import { CreateNightForm, nightCreateError } from "./create-night";
import type { ErrorContext, HulcUiCode } from "./errors";
import { nightLabel, shortTime } from "./format";
import { nightHref, teamHref } from "./hrefs";
import { ErrorBanner, Masthead, Pill, cx } from "./parts";
import type { ClearFn } from "./session-binding";
import styles from "./hulc.module.css";

export { nightHref };

type Api = Pick<
  HulcApi,
  | "getInbox"
  | "assign"
  | "unassign"
  | "confirmReconnect"
  | "listNights"
  | "listCampuses"
  | "listNightTypes"
  | "createNight"
  | "listMyPeople"
>;

export interface FollowUpHomeProps {
  showInbox: boolean;
  showNights: boolean;
  /** Captains and above: the Team and invites link (shown once a campus says can.manageTeam). */
  showTeam?: boolean;
  /** Captains and national admins: "Asked to be contacted again" (canSeeReconnectRequests). */
  showReconnect?: boolean;
  /** ?campusId= from the URL: the inbox campus to start on. */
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

const OWNER_ROLES: readonly HulcRole[] = ["national_admin", "captain", "core_team", "follow_up_helper"];

/** Follows people up somewhere: shows "Your people". */
export function followsPeople(campuses: readonly HulcCampusOption[]): boolean {
  return campuses.some((c) => c.roles.some((r) => OWNER_ROLES.includes(r)));
}

/** Core team with no captain / national admin role anywhere: the HULC_CORE_TEAM_CAP applies. Captains have no cap. */
export function isCapped(campuses: readonly HulcCampusOption[]): boolean {
  const roles = new Set(campuses.flatMap((c) => c.roles));
  return roles.has("core_team") && !roles.has("captain") && !roles.has("national_admin");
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
  const [campuses, setCampuses] = useState<HulcCampusOption[] | null>(null);
  const [campusesError, setCampusesError] = useState<HulcUiCode | null>(null);
  const [nights, setNights] = useState<HulcNightSummary[] | null>(null);
  const [nightsError, setNightsError] = useState<HulcUiCode | null>(null);

  const loadCampuses = useCallback(async () => {
    setCampusesError(null);
    const result = await api.listCampuses();
    if (result.ok) setCampuses(result.data);
    else setCampusesError(result.code);
  }, [api]);

  const loadNights = useCallback(async () => {
    setNightsError(null);
    const result = await api.listNights();
    if (result.ok) setNights(result.data);
    else setNightsError(result.code);
  }, [api]);

  useEffect(() => {
    void loadCampuses();
  }, [loadCampuses]);

  useEffect(() => {
    if (showNights) void loadNights();
  }, [showNights, loadNights]);

  const inboxCampuses = useMemo(() => (campuses ?? []).filter((c) => c.can.inbox), [campuses]);
  const nightCampuses = useMemo(() => (campuses ?? []).filter((c) => c.can.createNight), [campuses]);
  const teamAllowed = showTeam && (campuses ?? []).some((c) => c.can.manageTeam);
  const teamCampus = (campuses ?? []).find((c) => c.can.manageTeam && c.id === campusId)?.id ?? null;
  const withPeople = campuses ? followsPeople(campuses) : false;
  const inboxVisible = showInbox && campuses !== null && inboxCampuses.length > 0;

  if (accessLost) return <AccessLost />;

  const nothing = campuses !== null && !withPeople && !inboxVisible && !showNights && nightCampuses.length === 0;

  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={HOME.eyebrow} title={HOME.title} />
        {campusesError ? <ErrorBanner code={campusesError} onRetry={() => void loadCampuses()} /> : null}
        {!campuses && !campusesError ? (
          <>
            <p className={styles.visuallyHidden} role="status">
              {COMMON.loading}
            </p>
            <div className={styles.skeleton} />
          </>
        ) : null}
        {nothing ? (
          <div className={styles.empty}>
            <h2 className={styles.sectionTitle}>{HOME.nothingTitle}</h2>
            <p className={styles.muted}>{HOME.nothingBody}</p>
          </div>
        ) : null}
        {withPeople && campuses ? <MyPeopleSection api={api} capped={isCapped(campuses)} /> : null}
        {inboxVisible ? (
          <InboxSection api={api} campuses={inboxCampuses} wantedCampusId={campusId} showReconnect={showReconnect} />
        ) : null}
        {nightCampuses.length > 0 ? (
          <CreateNightSection api={api} campuses={nightCampuses} onCreated={() => void loadNights()} />
        ) : null}
        {showNights ? <NightsSection nights={nights} errorCode={nightsError} onRetry={() => void loadNights()} /> : null}
        {teamAllowed ? (
          <Link className={styles.secondary} href={teamHref(teamCampus)} data-testid="team-link">
            {HOME.team}
          </Link>
        ) : null}
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Your people
// ---------------------------------------------------------------------------

function MyPeopleSection({ api, capped }: { api: Api; capped: boolean }) {
  const [people, setPeople] = useState<HulcMyPerson[] | null>(null);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);

  const load = useCallback(async () => {
    setErrorCode(null);
    setPeople(null);
    const result = await api.listMyPeople();
    if (result.ok) setPeople(result.data);
    else setErrorCode(result.code);
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const state = errorCode ? "error" : people ? "ready" : "loading";
  return <CoreHome state={state} people={people ?? []} capped={capped} errorCode={errorCode ?? undefined} onRetry={() => void load()} />;
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

function InboxSection({
  api,
  campuses,
  wantedCampusId,
  showReconnect,
}: {
  api: Api;
  /** Campuses with can.inbox (at least one). */
  campuses: HulcCampusOption[];
  wantedCampusId: string | null;
  showReconnect: boolean;
}) {
  const [campusId, setCampusId] = useState<string>(() =>
    wantedCampusId && campuses.some((c) => c.id === wantedCampusId) ? wantedCampusId : campuses[0]!.id
  );
  const campus = campuses.find((c) => c.id === campusId) ?? campuses[0]!;
  const [state, setState] = useState<CampusInboxState>("loading");
  const [inbox, setInbox] = useState<HulcInbox | null>(null);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [errorContext, setErrorContext] = useState<ErrorContext | undefined>(undefined);
  const [assigned, setAssigned] = useState<AssignedBanner | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [reconnectNotice, setReconnectNotice] = useState<string | null>(null);

  /** The server's per-campus answer, narrowed by the campus's can.assign. */
  const gate = useCallback(
    (data: HulcInbox): HulcInbox => ({
      ...data,
      viewer: { ...data.viewer, canAssignOthers: data.viewer.canAssignOthers && campus.can.assign },
    }),
    [campus.can.assign]
  );

  const refresh = useCallback(async () => {
    const fresh = await api.getInbox(campus.id);
    if (fresh.ok) setInbox(gate(fresh.data));
  }, [api, campus.id, gate]);

  const load = useCallback(async () => {
    setState("loading");
    setErrorCode(null);
    const result = await api.getInbox(campus.id);
    if (result.ok) {
      setInbox(gate(result.data));
      return setState("ready");
    }
    setErrorCode(result.code);
    setState("error");
  }, [api, campus.id, gate]);

  useEffect(() => {
    void load();
  }, [load]);

  async function assign(person: HulcInboxPerson, owner: HulcOwnerOption | "me") {
    if (busy) return;
    setBusy(person.id);
    setErrorCode(null);
    setAssigned(null);
    setReconnectNotice(null);
    const result = await api.assign(person.id, { ownerUserId: owner === "me" ? "me" : owner.userId });
    setBusy(null);
    if (result.ok) {
      setInbox((current) => (current ? { ...current, people: current.people.filter((p) => p.id !== person.id) } : current));
      setAssigned({ personId: person.id, personName: person.displayName, ownerName: owner === "me" ? null : owner.name });
      return;
    }
    setErrorContext(owner === "me" ? { self: true } : { ownerName: owner.name });
    setErrorCode(result.code);
    // The list is out of date: someone else took them, or they can't be contacted now.
    if (result.code === "already_owned" || result.code === "person_not_contactable" || result.code === "not_found") void refresh();
  }

  async function undo() {
    if (!assigned || undoing) return;
    setUndoing(true);
    setErrorCode(null);
    const result = await api.unassign(assigned.personId);
    setUndoing(false);
    if (!result.ok) {
      setErrorContext(undefined);
      return setErrorCode(result.code === "not_found" ? "cannot_open_person" : result.code);
    }
    setAssigned({ ...assigned, undone: true });
    void refresh();
  }

  async function confirmReconnect(request: HulcReconnectRequest, reason: string): Promise<HulcUiCode | null> {
    setReconnectNotice(null);
    const result = await api.confirmReconnect(request.id, { reason });
    if (result.ok) {
      setReconnectNotice(INBOX.reconnectConfirmed(request.displayName));
      void refresh();
      return null;
    }
    // Someone else already dealt with it, or it is gone (404): the list is out of date. A 404
    // is not an error page: the row itself says it is no longer available (ReconnectRequests).
    if (result.code === "already_resolved" || result.code === "not_found") void refresh();
    return result.code;
  }

  return (
    <>
      {campuses.length > 1 ? (
        <div className={styles.field} data-testid="inbox-campus">
          <label htmlFor="hulc-inbox-campus" className={styles.label}>
            {INBOX.pickCampusLabel}
          </label>
          <select
            id="hulc-inbox-campus"
            className={styles.input}
            value={campus.id}
            onChange={(e) => {
              setAssigned(null);
              setReconnectNotice(null);
              setCampusId(e.target.value);
            }}
          >
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <CampusInbox
        state={state}
        inbox={inbox}
        assigned={assigned}
        busyPersonId={busy}
        errorCode={errorCode ?? undefined}
        errorContext={errorContext}
        onAssign={(person, owner) => void assign(person, owner)}
        onRetry={() => void load()}
        showReconnect={showReconnect && campus.can.assign}
        onUndo={() => void undo()}
        undoing={undoing}
        onConfirmReconnect={campus.can.assign ? confirmReconnect : undefined}
        reconnectNotice={reconnectNotice}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Set up a night
// ---------------------------------------------------------------------------

function CreateNightSection({ api, campuses, onCreated }: { api: Api; campuses: HulcCampusOption[]; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [types, setTypes] = useState<HulcNightTypeOption[] | null>(null);
  const [typesError, setTypesError] = useState<HulcUiCode | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [fieldKeys, setFieldKeys] = useState<string[] | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  const loadTypes = useCallback(async () => {
    setTypesError(null);
    const result = await api.listNightTypes();
    if (result.ok) setTypes(result.data);
    else setTypesError(result.code);
  }, [api]);

  function start() {
    setOpen(true);
    setNotice(null);
    setErrorCode(null);
    setFieldKeys(undefined);
    setFormKey((k) => k + 1);
    if (!types) void loadTypes();
  }

  async function create(body: HulcCreateNightBody) {
    if (saving) return;
    setSaving(true);
    setErrorCode(null);
    setFieldKeys(undefined);
    const result = await api.createNight(body);
    setSaving(false);
    if (!result.ok) {
      setErrorCode(nightCreateError(result.code));
      setFieldKeys(result.fieldKeys);
      return;
    }
    setOpen(false);
    setNotice(HOME.newNightCreated);
    onCreated();
  }

  return (
    <section className={styles.stackTight} data-testid="new-night">
      {notice ? (
        <p className={cx(styles.banner, styles.bannerGood)} role="status">
          {notice}
        </p>
      ) : null}
      {open ? (
        <CreateNightForm
          key={formKey}
          campuses={campuses}
          nightTypes={types}
          nightTypesError={typesError}
          onRetryNightTypes={() => void loadTypes()}
          onSubmit={(body) => void create(body)}
          onCancel={() => setOpen(false)}
          saving={saving}
          errorCode={errorCode ?? undefined}
          serverFieldKeys={fieldKeys}
        />
      ) : (
        <button type="button" className={styles.secondary} onClick={start} data-testid="new-night-button">
          {HOME.newNight}
        </button>
      )}
    </section>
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
