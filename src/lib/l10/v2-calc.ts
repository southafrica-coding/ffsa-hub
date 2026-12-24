// Pure calculations for the L10 v2 APIs: scorecard hit/miss, milestone
// completion, meeting ratings, To-Do completion and pagination cursors.
// No database access, so each rule is unit-tested directly.

import type { L10GoalDirection } from "./types";

export type ScorecardStatus = "on_track" | "off_track" | "missing" | "no_goal";
export type ScorecardTrend = "up" | "down" | "flat" | null;

/** A stored number, which PostgREST may send as a number or a numeric string. */
export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Whole percent, or null when there is nothing to count. */
export function percent(part: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((part / total) * 100);
}

/** Did a weekly value meet the goal? */
export function scorecardStatus(
  value: number | null,
  goal: number | null,
  direction: L10GoalDirection | string | null
): ScorecardStatus {
  if (value === null) return "missing";
  if (goal === null) return "no_goal";
  if (direction === "at_most") return value <= goal ? "on_track" : "off_track";
  if (direction === "exactly") return value === goal ? "on_track" : "off_track";
  return value >= goal ? "on_track" : "off_track";
}

/** Latest entered value against the entered value before it. */
export function scorecardTrend(values: readonly (number | null)[]): { trend: ScorecardTrend; change: number | null } {
  const entered = values.filter((v): v is number => v !== null);
  if (entered.length < 2) return { trend: null, change: null };
  const change = round2(entered[entered.length - 1] - entered[entered.length - 2]);
  return { trend: change > 0 ? "up" : change < 0 ? "down" : "flat", change };
}

export type MilestoneProgress = { completedCount: number; totalCount: number; percentComplete: number };

export function milestoneProgress(milestones: readonly { done: boolean }[]): MilestoneProgress {
  const totalCount = milestones.length;
  const completedCount = milestones.filter((m) => m.done).length;
  return { completedCount, totalCount, percentComplete: totalCount ? Math.round((completedCount / totalCount) * 100) : 0 };
}

/** Mean of the ratings given, one decimal; null when nobody rated. */
export function meanRating(ratings: readonly unknown[]): { average: number | null; count: number } {
  const rated = ratings.map(toNumber).filter((r): r is number => r !== null);
  if (!rated.length) return { average: null, count: 0 };
  return { average: Math.round((rated.reduce((s, r) => s + r, 0) / rated.length) * 10) / 10, count: rated.length };
}

// ── History cursor ─────────────────────────────────────────
// Keyset cursor: (ended_at, id) of the last row on the page, base64url JSON.

export type HistoryCursor = { endedAt: string; id: string };

export function encodeCursor(c: HistoryCursor): string {
  return Buffer.from(JSON.stringify([c.endedAt, c.id]), "utf8").toString("base64url");
}

export function decodeCursor(raw: string): HistoryCursor | null {
  if (!/^[A-Za-z0-9_-]{1,400}$/.test(raw)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [endedAt, id] = parsed;
    if (typeof endedAt !== "string" || Number.isNaN(Date.parse(endedAt))) return null;
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    return { endedAt, id };
  } catch {
    return null;
  }
}
