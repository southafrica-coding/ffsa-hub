"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { l10Pages } from "@/components/departments/l10/api";
import { reportWeek, scoreRows } from "@/components/departments/l10/derive";
import type { L10Measurable, L10MeasurableValue, L10Rock } from "@/components/departments/l10/types";

interface GlanceTeam {
  id: string;
  name: string;
}

export interface ScorecardGlanceRow {
  id: string;
  teamName: string;
  title: string;
  value: string;
  goal: string;
  status: "on" | "off" | "not_marked";
}

export interface LiveGlance {
  state: "loading" | "ready" | "unavailable";
  teams: GlanceTeam[];
  scorecard: ScorecardGlanceRow[];
  onTrack: number;
  measured: number;
  rocks: { onTrack: number; offTrack: number; done: number; total: number } | null;
  openTodos: number;
  openIssues: number;
}

const EMPTY: LiveGlance = {
  state: "loading",
  teams: [],
  scorecard: [],
  onTrack: 0,
  measured: 0,
  rocks: null,
  openTodos: 0,
  openIssues: 0,
};

function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

async function readJson(url: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (Array.isArray(data)) return { teams: data };
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function plainNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatValue(unit: string | undefined, value: number | null): string {
  if (value == null) return "—";
  if (unit === "yes_no") return Number(value) >= 1 ? "Yes" : "No";
  if (unit === "percent") return plainNumber(Number(value)) + "%";
  if (unit === "currency" || unit === "zar") return "R" + plainNumber(Number(value));
  return plainNumber(Number(value));
}

function goalText(m: L10Measurable): string {
  if (m.goal_value == null) return "No goal set";
  const goal = formatValue(m.unit, Number(m.goal_value));
  if (m.goal_direction === "at_most") return "Goal: at most " + goal;
  if (m.goal_direction === "exactly") return "Goal: exactly " + goal;
  return "Goal: at least " + goal;
}

/** Pure summary of the team details, exported for tests. */
export function summariseTeamDetails(details: Record<string, unknown>[], week: string): Omit<LiveGlance, "state" | "teams"> {
  const scorecard: ScorecardGlanceRow[] = [];
  let onTrack = 0;
  let measured = 0;
  let rocksOn = 0;
  let rocksOff = 0;
  let rocksDone = 0;
  let rocksTotal = 0;
  let openTodos = 0;
  let openIssues = 0;
  for (const detail of details) {
    const team = (detail.team ?? {}) as { name?: unknown };
    const teamName = typeof team.name === "string" ? team.name : "Team";
    const rows = scoreRows(list<L10Measurable>(detail.measurables), list<L10MeasurableValue>(detail.measurable_values), week);
    for (const row of rows) {
      if (row.status === "on") onTrack += 1;
      if (row.status !== "not_marked") measured += 1;
      scorecard.push({
        id: row.measurable.id,
        teamName,
        title: row.measurable.title,
        value: formatValue(row.measurable.unit, row.value),
        goal: goalText(row.measurable),
        status: row.status,
      });
    }
    for (const rock of list<L10Rock>(detail.rocks)) {
      rocksTotal += 1;
      if (rock.status === "done") rocksDone += 1;
      else if (rock.status === "off_track") rocksOff += 1;
      else rocksOn += 1;
    }
    openTodos += list<{ done?: boolean }>(detail.todos).filter((todo) => !todo.done).length;
    openIssues += list<{ status?: string }>(detail.issues).filter((issue) => issue.status !== "solved").length;
  }
  return {
    scorecard,
    onTrack,
    measured,
    rocks: rocksTotal > 0 ? { onTrack: rocksOn, offTrack: rocksOff, done: rocksDone, total: rocksTotal } : null,
    openTodos,
    openIssues,
  };
}

function useLiveGlance(slug: string, enabled: boolean): LiveGlance {
  const [glance, setGlance] = useState<LiveGlance>(EMPTY);
  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    const base = "/api/departments/" + encodeURIComponent(slug) + "/l10";
    void (async () => {
      const listed = await readJson(base, ac.signal);
      if (ac.signal.aborted) return;
      if (!listed || !Array.isArray(listed.teams)) {
        setGlance({ ...EMPTY, state: "unavailable" });
        return;
      }
      const teams = (listed.teams as unknown[])
        .map((raw) => {
          const row = raw as { id?: unknown; name?: unknown; is_active?: unknown; team?: { id?: unknown; name?: unknown } };
          if (row.is_active === false) return null;
          const id = typeof row.id === "string" ? row.id : typeof row.team?.id === "string" ? row.team.id : null;
          const name = typeof row.name === "string" ? row.name : typeof row.team?.name === "string" ? row.team.name : "Team";
          return id ? { id, name } : null;
        })
        .filter((team): team is GlanceTeam => team !== null)
        .slice(0, 6);
      const details = await Promise.all(teams.map((team) => readJson(base + "/teams/" + encodeURIComponent(team.id), ac.signal)));
      if (ac.signal.aborted) return;
      const loaded = details.filter((detail): detail is Record<string, unknown> => detail !== null);
      setGlance({ state: "ready", teams, ...summariseTeamDetails(loaded, reportWeek(Date.now())) });
    })();
    return () => ac.abort();
  }, [slug, enabled]);
  return glance;
}

const STATUS_COPY: Record<ScorecardGlanceRow["status"], string> = {
  on: "On track",
  off: "Off track",
  not_marked: "Not entered yet",
};

const STATUS_CLASS: Record<ScorecardGlanceRow["status"], string> = {
  on: "border-[color:var(--grass,#3f8f4f)] text-[color:var(--grass,#2f7a3f)]",
  off: "border-[color:var(--amber,#c98a00)] text-[color:var(--amber,#9a6a00)]",
  not_marked: "border-border text-[color:var(--text-muted)]",
};

/**
 * Cockpit L10 live view: the weekly scorecard (numbers each team tracks) plus
 * to-dos and issues, read live from the existing L10 API. Plain-English labels.
 */
export function LiveScorecardGlance({ slug, enabled }: { slug: string; enabled: boolean }) {
  const glance = useLiveGlance(slug, enabled);
  const pages = l10Pages(slug);

  if (!enabled) {
    return (
      <section aria-labelledby="dept-scorecard-heading" data-cockpit-scorecard className="border border-border bg-white">
        <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
          <h3 id="dept-scorecard-heading" className="text-sm font-semibold text-ink">Weekly scorecard</h3>
        </header>
        <p className="px-4 py-4 text-sm text-[color:var(--text-secondary)]">
          This department has no weekly meeting team yet, so there are no weekly numbers to show.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="dept-scorecard-heading" data-cockpit-scorecard className="border border-border bg-white">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border px-4 py-3">
        <h3 id="dept-scorecard-heading" className="text-sm font-semibold text-ink">Weekly scorecard</h3>
        <span className="text-xs text-[color:var(--text-muted)]">Last week&apos;s numbers</span>
      </header>
      {glance.state === "loading" ? (
        <p className="px-4 py-4 text-sm text-[color:var(--text-secondary)]" role="status">Loading this week&apos;s numbers…</p>
      ) : null}
      {glance.state === "unavailable" ? (
        <p className="px-4 py-4 text-sm text-[color:var(--text-secondary)]">
          The weekly numbers couldn&apos;t be loaded right now. Open the weekly meeting to see them.
        </p>
      ) : null}
      {glance.state === "ready" ? (
        <>
          <div className="grid grid-cols-3 divide-x divide-border border-b border-border">
            <GlanceStat
              label="Numbers on track"
              value={glance.measured > 0 ? glance.onTrack + "/" + glance.measured : "—"}
              note={glance.scorecard.length === 0 ? "None set yet" : glance.measured === 0 ? "None entered yet" : "Of those entered"}
            />
            <GlanceStat label="Open to-dos" value={String(glance.openTodos)} note="Due within 7 days" />
            <GlanceStat label="Open issues" value={String(glance.openIssues)} note="Waiting to be solved" />
          </div>
          {glance.scorecard.length > 0 ? (
            <ul className="divide-y divide-border">
              {glance.scorecard.slice(0, 6).map((row) => (
                <li key={row.teamName + row.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{row.title}</p>
                    <p className="truncate text-xs text-[color:var(--text-secondary)]">
                      {row.teamName} · {row.goal}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm font-semibold tabular-nums text-ink">{row.value}</span>
                    <span className={"inline-flex items-center border px-1.5 py-0.5 text-[11px] font-medium " + STATUS_CLASS[row.status]}>
                      {STATUS_COPY[row.status]}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-sm text-[color:var(--text-secondary)]">No weekly numbers are set up for this team yet.</p>
          )}
          {glance.teams.length > 0 ? (
            <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
              {glance.teams.map((team) => (
                <Link
                  key={team.id}
                  href={pages.team(team.id)}
                  className="inline-flex min-h-11 items-center border border-border bg-bone px-3 py-2 text-xs font-medium text-ink hover:border-ink"
                >
                  {team.name} →
                </Link>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function GlanceStat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 px-3 py-3">
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[color:var(--text-muted)]">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{value}</p>
      <p className="mt-0.5 text-[11px] leading-4 text-[color:var(--text-secondary)]">{note}</p>
    </div>
  );
}
