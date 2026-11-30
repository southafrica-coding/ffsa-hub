"use client";

import { useEffect, useMemo, useState } from "react";
import { PcoStatusBadge } from "@/components/missio/serve-join/pco-status-badge";
import page from "@/components/missio/volunteers/volunteers-page.module.css";
import { pcoBadgeState } from "@/lib/missio/serve-join/pco-status";
import { ROLE_LABELS, AGE_BAND_LABELS } from "@/lib/missio/serve-join/schema";
import { SERVE_TEAMS } from "@/lib/missio/serve-teams";
import { whatsAppThreadHref } from "@/components/missio/whatsapp/client";
import type { SignupStatus, SignupView } from "@/lib/missio/serve-join/types";
import styles from "./signups-board.module.css";

const STATUSES: SignupStatus[] = ["new", "reviewed", "invited", "closed"];
const STATUS_LABEL: Record<SignupStatus, string> = {
  new: "New",
  reviewed: "Reviewed",
  invited: "Invited",
  closed: "Closed",
};
const STATUS_TONE: Record<SignupStatus, string> = {
  new: "new",
  reviewed: "reviewed",
  invited: "invited",
  closed: "closed",
};

export type SignupsInviteView = { copyUrl: string | null; resendEnabled: boolean };

function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

function parseBoard(body: unknown): { signups: SignupView[]; pcoInvite: SignupsInviteView } {
  const empty: SignupsInviteView = { copyUrl: null, resendEnabled: false };
  if (Array.isArray(body)) return { signups: body as SignupView[], pcoInvite: empty };
  if (!body || typeof body !== "object") return { signups: [], pcoInvite: empty };
  const record = body as { signups?: unknown; pcoInvite?: { copyUrl?: unknown; resendEnabled?: unknown } };
  const signups = Array.isArray(record.signups) ? (record.signups as SignupView[]) : [];
  const copyUrl = typeof record.pcoInvite?.copyUrl === "string" ? record.pcoInvite.copyUrl : null;
  return { signups, pcoInvite: { copyUrl, resendEnabled: Boolean(record.pcoInvite?.resendEnabled) } };
}

export function ServeSignupsBoard({
  initial = null,
  initialInvite = null,
  live = initial == null,
}: {
  initial?: SignupView[] | null;
  initialInvite?: SignupsInviteView | null;
  live?: boolean;
}) {
  const [rows, setRows] = useState<SignupView[]>(initial ?? []);
  const [invite, setInvite] = useState<SignupsInviteView>(initialInvite ?? { copyUrl: null, resendEnabled: false });
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error" | "opening">(initial ? "ready" : "loading");
  const [statusFilter, setStatusFilter] = useState<SignupStatus | null>(null);
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const [needsInviteOnly, setNeedsInviteOnly] = useState(false);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    fetch("/api/missio/serve-signups", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (body && typeof body === "object" && "code" in body && body.code === "opening_soon") {
          return { openingSoon: true as const, message: String(body.error || "Sign-ups are opening soon. Please check back shortly.") };
        }
        if (!response.ok) throw new Error(body?.error || "Sign-ups didn't load.");
        return { openingSoon: false as const, board: parseBoard(body) };
      })
      .then((result) => {
        if (cancelled) return;
        if (result.openingSoon) {
          setError(result.message);
          setPhase("opening");
          return;
        }
        setRows(result.board.signups);
        setInvite(result.board.pcoInvite);
        setPhase("ready");
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "Sign-ups didn't load.");
        setPhase("error");
      });
    return () => {
      cancelled = true;
    };
  }, [live]);

  async function setStatus(id: string, status: SignupStatus) {
    const previous = rows;
    setRows((current) => current.map((row) => (row.id === id ? { ...row, status } : row)));
    const response = await fetch(`/api/missio/serve-signups/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!response.ok) {
      setRows(previous);
      const body = await response.json().catch(() => null);
      setError(body?.error || "Couldn't update that sign-up.");
    }
  }

  const statusCounts = useMemo(() => {
    const counts = { new: 0, reviewed: 0, invited: 0, closed: 0 } as Record<SignupStatus, number>;
    for (const row of rows) counts[row.status] += 1;
    return counts;
  }, [rows]);

  const needsInviteCount = useMemo(
    () => rows.reduce((sum, row) => sum + row.people.filter((person) => pcoBadgeState(person) === "needs_invite").length, 0),
    [rows]
  );

  const teamCounts = useMemo(() => {
    const counts = new Map<string, { id: string; label: string; count: number }>();
    for (const team of SERVE_TEAMS) counts.set(team.id, { id: team.id, label: team.label, count: 0 });
    for (const row of rows) {
      for (const person of row.people) {
        const ids = person.teamIds?.length ? person.teamIds : [];
        for (const id of ids) {
          const current = counts.get(id) ?? { id, label: id, count: 0 };
          current.count += 1;
          counts.set(id, current);
        }
      }
    }
    return [...counts.values()].filter((team) => team.count > 0);
  }, [rows]);

  const visible = useMemo(() => {
    return rows.filter((row) => {
      if (statusFilter && row.status !== statusFilter) return false;
      if (needsInviteOnly && !row.people.some((person) => pcoBadgeState(person) === "needs_invite")) return false;
      if (teamFilter && !row.people.some((person) => (person.teamIds ?? []).includes(teamFilter))) return false;
      return true;
    });
  }, [rows, statusFilter, needsInviteOnly, teamFilter]);

  const showChips = phase === "ready" && rows.length > 0;

  return (
    <section className={styles.root} data-testid="serve-signups-board" aria-labelledby="signups-heading">
      <div className={page.sectionHead}>
        <h2 id="signups-heading">Sign-ups</h2>
        {phase === "ready" && rows.length > 0 ? (
          <p className={page.meta}>
            {rows.length === 1 ? "1 sign-up" : `${rows.length} sign-ups`}
          </p>
        ) : null}
      </div>

      {showChips ? (
        <div className={page.chips} role="toolbar" aria-label="Filter sign-ups">
          {STATUSES.map((status) =>
            statusCounts[status] > 0 ? (
              <button
                key={status}
                type="button"
                className={page.chip}
                data-tone={STATUS_TONE[status]}
                aria-pressed={statusFilter === status}
                onClick={() => setStatusFilter((current) => (current === status ? null : status))}
              >
                <b>{statusCounts[status]}</b> {STATUS_LABEL[status]}
              </button>
            ) : null
          )}
          {needsInviteCount > 0 ? (
            <button
              type="button"
              className={page.chip}
              data-tone="needs"
              aria-pressed={needsInviteOnly}
              onClick={() => setNeedsInviteOnly((current) => !current)}
              data-testid="filter-needs-invite"
            >
              <b>{needsInviteCount}</b> Needs invite
            </button>
          ) : null}
          {teamCounts.map((team) => (
            <button
              key={team.id}
              type="button"
              className={page.chip}
              aria-pressed={teamFilter === team.id}
              onClick={() => setTeamFilter((current) => (current === team.id ? null : team.id))}
            >
              <b>{team.count}</b> {team.label}
            </button>
          ))}
        </div>
      ) : null}

      {phase === "loading" ? <p className={page.meta}>Loading sign-ups…</p> : null}
      {phase === "opening" ? <p className={page.notice}>{error ?? "Sign-ups are opening soon. Please check back shortly."}</p> : null}
      {phase === "error" && error ? <p className={page.error}>{error}</p> : null}
      {phase === "ready" && rows.length === 0 ? (
        <div className={page.empty} data-testid="signups-empty">
          <div className={page.emptyIcon} aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="9" cy="8" r="3" />
              <path d="M3.5 18c.6-2.6 2.6-4 5.5-4s4.9 1.4 5.5 4" />
              <circle cx="17" cy="9" r="2.5" />
              <path d="M16 14.2c2.4.3 4 1.6 4.5 3.8" />
            </svg>
          </div>
          <h3>No one has signed up yet</h3>
          <p>Share the form to get started.</p>
        </div>
      ) : null}
      {phase === "ready" && rows.length > 0 && visible.length === 0 ? (
        <p className={page.notice}>No sign-ups match these filters.</p>
      ) : null}

      <ul className={page.list}>
        {visible.map((row) => (
          <li key={row.id} className={page.card}>
            <div className={page.cardHead}>
              <div>
                <div className={page.nameRow}>
                  <p className={page.name}>{row.submitterName}</p>
                  {row.source === "whatsapp" ? (
                    <span className={page.sourceChip} data-testid="signup-source-whatsapp">
                      WhatsApp
                    </span>
                  ) : null}
                </div>
                <p className={page.meta}>
                  {formatWhen(row.createdAt)}
                  {row.source === "token" ? " · Personal link" : row.source === "open" ? " · Open form" : null}
                  {row.threadId ? (
                    <>
                      {" · "}
                      <a className={page.threadLink} href={whatsAppThreadHref({ threadId: row.threadId })}>
                        Open chat
                      </a>
                    </>
                  ) : null}
                </p>
              </div>
              <label className={page.statusField}>
                <span className={page.k}>Status</span>
                <select
                  className={page.status}
                  aria-label={`Status for ${row.submitterName}`}
                  value={row.status}
                  onChange={(event) => void setStatus(row.id, event.target.value as SignupStatus)}
                >
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className={page.facts}>
              <div className={page.fact}>
                <span className={page.k}>WhatsApp</span>
                <span className={page.v}>{row.submitterPhone}</span>
              </div>
              <div className={page.fact}>
                <span className={page.k}>Email</span>
                <span className={page.v}>{row.submitterEmail ?? "No email yet"}</span>
              </div>
              {row.availabilityLabel || row.timeLabels.length ? (
                <div className={page.fact}>
                  <span className={page.k}>When</span>
                  <span className={page.v}>{[row.availabilityLabel, ...row.timeLabels].filter(Boolean).join(" · ")}</span>
                </div>
              ) : null}
              {row.houseLabel || row.campusLabel ? (
                <div className={page.fact}>
                  <span className={page.k}>House</span>
                  <span className={page.v}>{row.houseLabel ?? row.campusLabel}</span>
                </div>
              ) : null}
              {row.note ? (
                <div className={page.fact}>
                  <span className={page.k}>Note</span>
                  <span className={page.v}>{row.note}</span>
                </div>
              ) : null}
            </div>
            <ul className={page.people}>
              {row.people.map((person) => (
                <li key={person.id} className={page.person}>
                  <p className={page.name}>{person.name}</p>
                  <p className={page.role}>
                    {ROLE_LABELS[person.role]}
                    {person.ageBand ? ` · ${AGE_BAND_LABELS[person.ageBand]}` : ` · ${person.kind === "child" ? "Child" : "Adult"}`}
                    {person.teams.length ? ` · ${person.teams.join(", ")}` : ""}
                  </p>
                  <PcoStatusBadge person={person} copyUrl={invite.copyUrl} resendEnabled={invite.resendEnabled} />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
