"use client";

/**
 * Team and invites, for captains (and national / FFSA admins):
 *
 *   GET  campuses               the campuses whose team the viewer manages (can.manageTeam)
 *   GET  nights                 the nights a host can be invited to
 *   GET  roles?campusId=        who has a role on the campus (HulcGrant.grantee: name and
 *                               email, or null when the server won't name them)
 *   POST roles                  invite by email (HulcGrantBody): 201 a new grant ("Invite sent"),
 *                               200 already held ("Already has this role"); then the list is read
 *                               again with GET roles
 *   POST roles/:id/revoke       remove a role
 *
 * already_granted (409), cannot_grant_self (403), existing_login_needs_admin_link (409) and
 * every other error is shown by code, never by the server's text. 429 (30 invites an hour)
 * has its own plain copy.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  HULC_FOLLOW_UP_HREF,
  type HulcCampusOption,
  type HulcGrant,
  type HulcGrantBody,
  type HulcNightSummary,
  type HulcRole,
} from "@/lib/hulc/contract";
import { AccessLost, useHulcAccess } from "./access";
import { createHulcApi, type HulcApi } from "./api";
import { COMMON, ROLE_LABEL, TEAM } from "./copy";
import type { HulcUiCode } from "./errors";
import { dayAndTime, nightLabel, shortTime } from "./format";
import { InviteForm, InviteSentView, hostNightError } from "./invite-setup";
import { ErrorBanner, Masthead, Sheet, cx } from "./parts";
import type { ClearFn } from "./session-binding";
import styles from "./hulc.module.css";
import type { CampusOption, NightOption } from "./view-models";

type Api = Pick<HulcApi, "listCampuses" | "listNights" | "listGrants" | "grantRole" | "revokeRole">;

export interface TeamFlowProps {
  /** ?campusId= from the URL. */
  campusId?: string | null;
  /** Injected in tests and the harness. */
  api?: Api;
  /** Start on the invite form (the harness uses it). */
  startInviting?: boolean;
  /** Injected in tests: what runs when access is lost (defaults to clearHulcData). */
  clear?: ClearFn;
  /** Injected in tests: "now" for the 60-day host rule. */
  now?: () => number;
}

/** The invite's own words for a 429. */
export function inviteErrorCode(code: HulcUiCode): HulcUiCode {
  return code === "rate_limited" ? "invite_rate_limited" : code;
}

/** The campuses whose team the viewer manages (GET campuses, can.manageTeam), by name. */
export function teamCampuses(campuses: readonly HulcCampusOption[]): CampusOption[] {
  return campuses
    .filter((c) => c.can.manageTeam)
    .map((c) => ({ id: c.id, name: c.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A grant's name line and the line under it. Null grantee: neutral words, nothing guessed. */
export function granteeLines(grant: Pick<HulcGrant, "grantee">): { name: string; sub: string | null } {
  const g = grant.grantee;
  if (!g) return { name: TEAM.someone, sub: TEAM.nameNotShown };
  return { name: g.displayName || TEAM.someone, sub: g.email };
}

/**
 * Nights a host can be added to, soonest first: not closed, and inside Backend's window
 * (hostNightProblem in @/lib/hulc/grants: at most 60 days ahead, not over).
 */
export function nightOptions(nights: readonly HulcNightSummary[], now: number = Date.now()): NightOption[] {
  return nights
    .filter((n) => n.status !== "closed" && !hostNightError(n.startsAt, now))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .map((n) => ({ id: n.id, campusId: n.campusId, startsAt: n.startsAt, label: `${nightLabel(n)}, ${shortTime(n.startsAt)}` }));
}

type Screen = "list" | "invite" | "sent";

export function TeamFlow({ campusId: wanted = null, api: injected, startInviting = false, clear, now = Date.now }: TeamFlowProps) {
  const { api, accessLost } = useHulcAccess<Api>(injected, () => createHulcApi(), { clear });
  const [campusList, setCampusList] = useState<HulcCampusOption[] | null>(null);
  const [nights, setNights] = useState<HulcNightSummary[] | null>(null);
  const [campusId, setCampusId] = useState<string | null>(wanted);
  const [grants, setGrants] = useState<HulcGrant[] | null>(null);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [screen, setScreen] = useState<Screen>(startInviting ? "invite" : "list");
  const [sending, setSending] = useState(false);
  const [inviteError, setInviteError] = useState<HulcUiCode | null>(null);
  const [inviteFields, setInviteFields] = useState<string[] | undefined>(undefined);
  const [sent, setSent] = useState<{ firstName: string; campusId: string; role: HulcRole; created: boolean } | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [revoking, setRevoking] = useState<HulcGrant | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const campuses = useMemo(() => teamCampuses(campusList ?? []), [campusList]);
  const options = useMemo(() => nightOptions(nights ?? [], now()), [nights, now]);
  const campus = campuses.find((c) => c.id === campusId) ?? null;

  useEffect(() => {
    let active = true;
    void api.listCampuses().then((result) => {
      if (!active) return;
      if (!result.ok) return setErrorCode(result.code);
      setCampusList(result.data);
      const found = teamCampuses(result.data);
      setCampusId((current) => (current && found.some((c) => c.id === current) ? current : (found[0]?.id ?? null)));
    });
    // Nights only feed the host invite's night picker; a failure leaves it empty.
    void api.listNights().then((result) => {
      if (active) setNights(result.ok ? result.data : []);
    });
    return () => {
      active = false;
    };
  }, [api]);

  const loadGrants = useCallback(async () => {
    if (!campusId) return;
    setGrants(null);
    setErrorCode(null);
    const result = await api.listGrants(campusId);
    if (result.ok) setGrants(result.data);
    else setErrorCode(result.code);
  }, [api, campusId]);

  useEffect(() => {
    void loadGrants();
  }, [loadGrants]);

  async function invite(body: HulcGrantBody) {
    if (sending) return;
    setSending(true);
    setInviteError(null);
    setInviteFields(undefined);
    const result = await api.grantRole(body);
    setSending(false);
    if (!result.ok) {
      setInviteError(inviteErrorCode(result.code));
      setInviteFields(result.fieldKeys);
      return;
    }
    setSent({ firstName: body.firstName, campusId: body.campusId ?? "", role: body.role, created: result.data.created });
    setScreen("sent");
    void loadGrants();
  }

  async function revoke(grant: HulcGrant) {
    setRevokeBusy(true);
    setErrorCode(null);
    setNotice(null);
    const result = await api.revokeRole(grant.id);
    setRevokeBusy(false);
    setRevoking(null);
    if (!result.ok) return setErrorCode(result.code);
    setGrants((current) => (current ? current.filter((g) => g.id !== grant.id) : current));
    setNotice(TEAM.revoked);
  }

  function startInvite() {
    setInviteError(null);
    setInviteFields(undefined);
    setFormKey((k) => k + 1);
    setScreen("invite");
  }

  if (accessLost) return <AccessLost />;

  if (screen === "sent" && sent) {
    return (
      <InviteSentView
        firstName={sent.firstName}
        campusName={campuses.find((c) => c.id === sent.campusId)?.name ?? ""}
        role={sent.role}
        alreadyHeld={!sent.created}
        onAnother={startInvite}
        onDone={() => setScreen("list")}
      />
    );
  }

  if (screen === "invite" && campus) {
    return (
      <div>
        <InviteForm
          key={formKey}
          campuses={campuses}
          nights={options}
          defaultCampusId={campus.id}
          onSubmit={(body) => void invite(body)}
          sending={sending}
          errorCode={inviteError ?? undefined}
          serverFieldKeys={inviteFields}
        />
        <div className={styles.screen}>
          <button type="button" className={styles.link} onClick={() => setScreen("list")}>
            {COMMON.back}
          </button>
        </div>
      </div>
    );
  }

  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={campus ? TEAM.eyebrow(campus.name) : TEAM.eyebrowPlain} title={TEAM.title} />

        {campuses.length > 1 ? (
          <div className={styles.field}>
            <label htmlFor="hulc-team-campus" className={styles.label}>
              {TEAM.pickCampus}
            </label>
            <select
              id="hulc-team-campus"
              className={styles.input}
              value={campusId ?? ""}
              onChange={(e) => setCampusId(e.target.value)}
            >
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {notice ? (
          <p className={cx(styles.banner, styles.bannerGood)} role="status">
            {notice}
          </p>
        ) : null}
        {errorCode ? <ErrorBanner code={errorCode} onRetry={campusId ? () => void loadGrants() : undefined} /> : null}

        {campusList && campuses.length === 0 ? <p className={styles.muted}>{TEAM.noCampus}</p> : null}

        {campus ? (
          <button type="button" className={styles.primary} onClick={startInvite}>
            {TEAM.invite}
          </button>
        ) : null}

        {!grants && !errorCode && campus ? (
          <>
            <p className={styles.visuallyHidden} role="status">
              {COMMON.loading}
            </p>
            <div className={styles.skeleton} />
          </>
        ) : null}
        {grants && grants.length === 0 ? <p className={styles.muted}>{TEAM.empty}</p> : null}
        {grants && grants.length > 0 ? (
          <ul className={styles.list} data-testid="grants">
            {grants.map((grant) => {
              const who = granteeLines(grant);
              return (
              <li key={grant.id} className={styles.row} data-grant={grant.id}>
                <span className={styles.rowMain}>
                  <span className={styles.rowName}>{who.name}</span>
                  {who.sub ? (
                    <span className={styles.rowMeta} data-testid="grantee-sub">
                      {who.sub}
                    </span>
                  ) : null}
                  <span className={styles.rowMeta}>
                    {ROLE_LABEL[grant.role]} · {grant.expiresAt ? TEAM.ends(dayAndTime(grant.expiresAt)) : TEAM.noEnd}
                  </span>
                </span>
                <span className={styles.rowSide}>
                  {/* Whether this viewer may remove it is the server's call (forbidden / not_found). */}
                  <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setRevoking(grant)}>
                    {TEAM.revoke}
                  </button>
                </span>
              </li>
              );
            })}
          </ul>
        ) : null}

        <Link className={styles.link} href={HULC_FOLLOW_UP_HREF}>
          {TEAM.back}
        </Link>
      </div>

      {revoking ? (
        <Sheet title={TEAM.revokeTitle(ROLE_LABEL[revoking.role])} onClose={() => setRevoking(null)}>
          <div className={styles.stackTight}>
            <p className={styles.muted}>{TEAM.revokeBody}</p>
            <button type="button" className={styles.primary} disabled={revokeBusy} onClick={() => void revoke(revoking)}>
              {revokeBusy ? TEAM.revoking : TEAM.revokeConfirm}
            </button>
            <button type="button" className={styles.secondary} onClick={() => setRevoking(null)}>
              {COMMON.cancel}
            </button>
          </div>
        </Sheet>
      ) : null}
    </main>
  );
}
