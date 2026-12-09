// Pure rules for the department OKR page (Direction A board + Direction B
// guided check-in). No React and no database here, so every rule the page
// relies on is testable on its own (dept-model.test.ts).
//
// The department is the unit. Nothing in this file knows about people: a
// check-in is a department update, and its author is only ever an audit line.

import type { OkrKeyResult, OkrObjective, OkrStatus } from "@/types/okrs";

/* ── Department identity ─────────────────────────────────────────── */

/** The clusters staff_ministries.cluster can hold (see lib/org-chart/model.ts). */
export type DeptCluster = "leadership" | "outward" | "inward" | "backbone" | "alongside";

const CLUSTERS: readonly DeptCluster[] = ["leadership", "outward", "inward", "backbone", "alongside"];

/**
 * The colour key the page's CSS module paints the department with. There is no
 * colour column, so it comes from the cluster. OKR-only teams (no cluster) and
 * any value we don't know get the neutral swatch rather than a guess.
 */
export function deptColourKey(cluster: string | null | undefined): DeptCluster | "neutral" {
  return cluster && (CLUSTERS as readonly string[]).includes(cluster) ? (cluster as DeptCluster) : "neutral";
}

const CLUSTER_LINE: Record<DeptCluster, string> = {
  leadership: "Governance and oversight",
  outward: "Outward mission",
  inward: "Inward formation",
  backbone: "Backbone support",
  alongside: "Alongside",
};

/** "Department · Outward mission", or "OKR team" for a group with no roster. */
export function deptKindLine(kind: "ministry" | "team", cluster: string | null | undefined): string {
  if (kind === "team") return "OKR team";
  const key = deptColourKey(cluster);
  return key === "neutral" ? "Department" : `Department · ${CLUSTER_LINE[key]}`;
}

export interface LeaderRow {
  user_id: string;
  member_role: string | null;
  is_point_leader: boolean | null;
  status: string | null;
}

/**
 * The department's leaders, as context only: point leaders first, then other
 * leaders, in roster order. Inactive memberships and plain members are left
 * out, and a name we could not resolve is dropped rather than shown as
 * "Unknown".
 */
export function leaderNames(rows: LeaderRow[], names: Record<string, string>): string[] {
  const leaders = rows.filter(
    (r) => (r.member_role === "leader" || r.is_point_leader) && (r.status ?? "active") === "active"
  );
  const ordered = [...leaders.filter((r) => r.is_point_leader), ...leaders.filter((r) => !r.is_point_leader)];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of ordered) {
    const n = names[r.user_id];
    if (!n || n === "Unknown" || seen.has(r.user_id)) continue;
    seen.add(r.user_id);
    out.push(n);
  }
  return out;
}

/* ── Objectives and key results ─────────────────────────────────── */

/**
 * Objectives are often typed as "Title : statement". Split at display so the
 * card gets a short title and a one-line statement. Without the pattern the
 * description is the statement.
 */
export function splitObjectiveTitle(title: string, description: string | null): { short: string; statement: string | null } {
  const m = title.match(/^([\s\S]{2,80}?)\s+:\s+([\s\S]+)$/) ?? title.match(/^([^:]{2,60}):\s+([\s\S]+)$/);
  if (m) return { short: m[1].trim(), statement: m[2].trim() };
  return { short: title.trim(), statement: description?.trim() || null };
}

/**
 * "1.1", "2.3"… from position, not the stored label: the stored labels are
 * hand-typed and drift (1040's objective 3 says "KR 2.x").
 */
export function krCode(objectiveIndex: number, krIndex: number): string {
  return `${objectiveIndex + 1}.${krIndex + 1}`;
}

export interface BoardKr {
  kr: OkrKeyResult;
  code: string;
  objectiveIndex: number;
  objectiveId: string;
  objectiveShort: string;
}

/** Objectives and their key results in display order, with codes attached. */
export function orderObjectives(objectives: OkrObjective[]): OkrObjective[] {
  return [...objectives]
    .sort((a, b) => a.position - b.position)
    .map((o) => ({ ...o, okr_key_results: [...(o.okr_key_results ?? [])].sort((a, b) => a.position - b.position) }));
}

export function flattenKrs(ordered: OkrObjective[]): BoardKr[] {
  return ordered.flatMap((o, oi) =>
    (o.okr_key_results ?? []).map((kr, ki) => ({
      kr,
      code: krCode(oi, ki),
      objectiveIndex: oi,
      objectiveId: o.id,
      objectiveShort: splitObjectiveTitle(o.title, o.description).short,
    }))
  );
}

/* ── Time ───────────────────────────────────────────────────────── */

export const STALE_DAYS = 30;
const DAY = 86_400_000;

export type Freshness = "never" | "stale" | "fresh";

export function freshness(lastCheckinAt: string | null, now: Date): Freshness {
  if (!lastCheckinAt) return "never";
  const t = Date.parse(lastCheckinAt);
  if (Number.isNaN(t)) return "never";
  return now.getTime() - t > STALE_DAYS * DAY ? "stale" : "fresh";
}

/** "today", "yesterday", "5 days ago", "6 weeks ago", "4 months ago", "2 years ago". */
export function ago(iso: string, now: Date, short = false): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const days = Math.max(0, Math.floor((now.getTime() - t) / DAY));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) {
    const w = Math.floor(days / 7);
    return short ? `${w} wks ago` : `${w} weeks ago`;
  }
  if (days < 365) {
    const m = Math.floor(days / 30);
    return short ? `${m} mths ago` : `${m} months ago`;
  }
  const y = Math.floor(days / 365);
  return `${y} year${y === 1 ? "" : "s"} ago`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "18 Oct" in SAST, with the year only when it isn't the current one. */
export function shortDate(iso: string, now: Date): string {
  const t = Date.parse(iso.length === 10 ? `${iso}T12:00:00+02:00` : iso);
  if (Number.isNaN(t)) return "—";
  // SAST is a fixed UTC+2, no DST.
  const d = new Date(t + 2 * 3_600_000);
  const n = new Date(now.getTime() + 2 * 3_600_000);
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return d.getUTCFullYear() === n.getUTCFullYear() ? base : `${base} ${d.getUTCFullYear()}`;
}

/** The newest last_checkin_at across the department's key results. */
export function lastDepartmentUpdate(krs: Pick<OkrKeyResult, "last_checkin_at">[]): string | null {
  let best: string | null = null;
  let bestT = -Infinity;
  for (const k of krs) {
    if (!k.last_checkin_at) continue;
    const t = Date.parse(k.last_checkin_at);
    if (!Number.isNaN(t) && t > bestT) {
      bestT = t;
      best = k.last_checkin_at;
    }
  }
  return best;
}

/* ── Health, filters ────────────────────────────────────────────── */

/** Bar and legend order: done on the left, stuck on the right. */
export const BAR_ORDER: OkrStatus[] = ["complete", "moving_forward", "in_progress", "not_started", "stuck"];

export const STATUS_TEXT: Record<OkrStatus, string> = {
  complete: "Complete",
  moving_forward: "Moving forward",
  in_progress: "In progress",
  not_started: "Not started",
  stuck: "Stuck",
};

export function countByStatus(krs: Pick<OkrKeyResult, "current_status">[]): Record<OkrStatus, number> {
  const out: Record<OkrStatus, number> = { complete: 0, moving_forward: 0, in_progress: 0, not_started: 0, stuck: 0 };
  for (const k of krs) out[k.current_status] += 1;
  return out;
}

export type BoardFilter = "all" | "never" | "due" | OkrStatus;

/** "Due this month": not complete, and either never updated or stale. */
export function isDue(kr: Pick<OkrKeyResult, "current_status" | "last_checkin_at">, now: Date): boolean {
  return kr.current_status !== "complete" && freshness(kr.last_checkin_at, now) !== "fresh";
}

export function matchesFilter(
  kr: Pick<OkrKeyResult, "current_status" | "last_checkin_at" | "description">,
  filter: BoardFilter,
  query: string,
  now: Date,
  code?: string
): boolean {
  const q = query.trim().toLowerCase();
  if (q && !kr.description.toLowerCase().includes(q) && !(code && code.startsWith(q))) return false;
  if (filter === "all") return true;
  if (filter === "never") return !kr.last_checkin_at;
  if (filter === "due") return isDue(kr, now);
  return kr.current_status === filter;
}

export function filterCounts(krs: Pick<OkrKeyResult, "current_status" | "last_checkin_at">[], now: Date) {
  return {
    all: krs.length,
    never: krs.filter((k) => !k.last_checkin_at).length,
    due: krs.filter((k) => isDue(k, now)).length,
    ...countByStatus(krs),
  };
}

/** Whether the yellow monthly check-in nudge shows. */
export function checkinDue(krs: Pick<OkrKeyResult, "current_status" | "last_checkin_at">[], now: Date): boolean {
  if (krs.length === 0) return false;
  const last = lastDepartmentUpdate(krs);
  if (!last || freshness(last, now) === "stale") return true;
  return krs.some((k) => isDue(k, now));
}

/* ── Guided check-in (Direction B) ──────────────────────────────── */

export type QueueGroup = "stuck" | "never" | "stale" | "recent";

/**
 * The walk-through order: stuck first, then never updated, then the rest
 * oldest update first. Ties keep board order, so the queue reads like the page.
 */
export function checkinQueue(krs: BoardKr[], now: Date): { item: BoardKr; group: QueueGroup }[] {
  const tagged = krs.map((item, i) => {
    const f = freshness(item.kr.last_checkin_at, now);
    const group: QueueGroup =
      item.kr.current_status === "stuck" ? "stuck" : f === "never" ? "never" : f === "stale" ? "stale" : "recent";
    const t = item.kr.last_checkin_at ? Date.parse(item.kr.last_checkin_at) : 0;
    return { item, group, i, t };
  });
  const rank: Record<QueueGroup, number> = { stuck: 0, never: 1, stale: 2, recent: 3 };
  return tagged
    .sort((a, b) => rank[a.group] - rank[b.group] || (a.group === "stale" || a.group === "recent" ? a.t - b.t : 0) || a.i - b.i)
    .map(({ item, group }) => ({ item, group }));
}

/** Roughly ten seconds a key result, rounded up to a whole minute. */
export function minutesLeft(remaining: number): number {
  if (remaining <= 0) return 0;
  return Math.max(1, Math.ceil((remaining * 10) / 60));
}

/** Higher is better; stuck is the floor. */
const RANK: Record<OkrStatus, number> = { stuck: 0, not_started: 1, in_progress: 2, moving_forward: 3, complete: 4 };

export function movedUp(from: OkrStatus, to: OkrStatus): boolean {
  return RANK[to] > RANK[from];
}

export interface RunResult {
  krId: string;
  code: string;
  text: string;
  from: OkrStatus;
  to: OkrStatus;
}

export function summariseRun(results: RunResult[]) {
  return {
    reviewed: results.length,
    movedUp: results.filter((r) => movedUp(r.from, r.to)).length,
    stillStuck: results.filter((r) => r.to === "stuck").length,
    moves: results.filter((r) => r.from !== r.to),
  };
}

/* ── Errors: by code only, never the server's words ─────────────── */

export type SaveFailure = "auth" | "forbidden" | "invalid" | "missing" | "server" | "network";

export function failureFromStatus(status: number | null): SaveFailure {
  if (status === null) return "network";
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "missing";
  if (status === 400 || status === 409 || status === 422) return "invalid";
  return "server";
}

export function failureMessage(kind: SaveFailure, what = "that update"): string {
  switch (kind) {
    case "auth":
      return "Your session has ended. Sign in again, then post it.";
    case "forbidden":
      return what === "that update"
        ? "Only this department's leaders can post updates here."
        : `Only this department's leaders and admins can change ${what}.`;
    case "invalid":
      return `We couldn't save ${what}. Check what you entered and try again.`;
    case "missing":
      return "That key result no longer exists. Refresh the page.";
    case "network":
      return `You look offline. ${what[0].toUpperCase()}${what.slice(1)} hasn't been posted yet.`;
    default:
      return `Something went wrong saving ${what}. Try again.`;
  }
}

/* ── Tracked figures ────────────────────────────────────────────── */

/**
 * The figure a check-in should carry. The okr_checkins trigger copies the
 * latest check-in's value into okr_key_results.current_value, so posting null
 * would wipe a tracked figure. When nobody types a new one, the current figure
 * is carried forward.
 */
export function carriedValue(typed: number | null, current: number | null): number | null {
  return typed ?? current ?? null;
}

export type Override = { status: OkrStatus; value: number | null; at: string };

/** Our own post shown at once; the server's copy wins once it is newer. */
export function applyOverride(kr: OkrKeyResult, o: Override | undefined): OkrKeyResult {
  if (!o) return kr;
  if (kr.last_checkin_at && Date.parse(kr.last_checkin_at) > Date.parse(o.at)) return kr;
  return {
    ...kr,
    current_status: o.status,
    current_value: carriedValue(o.value, kr.current_value),
    last_checkin_at: o.at,
  };
}

/** Status presets the sheet offers as quick notes. */
export const QUICK_NOTES = ["On track", "Waiting on someone", "Need help"] as const;

/** Parse the optional number field; "" is no number, anything else must be finite. */
export function parseMetricInput(raw: string): { ok: true; value: number | null } | { ok: false } {
  const s = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (s === "") return { ok: true, value: null };
  const n = Number(s);
  return Number.isFinite(n) ? { ok: true, value: n } : { ok: false };
}

/** "Anna Kruger" → "Anna K", for the leaders line and the audit line. */
export function shortName(name: string | null | undefined): string | null {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts[0] === "Unknown") return null;
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}`;
}
