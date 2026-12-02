// Pure helpers for the host night screens. Gap maths is Data's
// (hulc_night_gap_status); the close step is Data's hulc_close_night (it
// refuses while any gap remains). These only shape what the API returns.

import { HULC_COUNT_KINDS, HULC_GAP_KINDS, type HulcCounts, type HulcGapLine, type HulcNightDetail, type HulcNightSummary } from "./contract";
import type { GapStatusRow, NightRow, NightState } from "./store";

const n = (value: unknown) => {
  const num = typeof value === "string" ? Number(value) : value;
  return typeof num === "number" && Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
};

export function toNightSummary(row: NightRow): HulcNightSummary {
  return {
    id: row.id,
    campusId: row.campus_id,
    campusName: row.campus?.name ?? "",
    nightTypeName: row.night_type?.name ?? "",
    title: row.title,
    location: row.location ?? null,
    startsAt: row.starts_at,
    status: row.status,
  };
}

export function toCounts(raw: Partial<Record<string, number>> | null | undefined): HulcCounts {
  return Object.fromEntries(HULC_COUNT_KINDS.map((kind) => [kind, n(raw?.[kind])])) as HulcCounts;
}

/**
 * One line per gap kind, in a fixed order, from hulc_night_gap_status rows.
 * `full` (captains, national admins, FFSA admins) keeps the per-line `added`
 * count. Everyone else (hosts) gets the line WITHOUT it (#844 review F1c):
 * `added` differs by match type (0 for an opted-out person), so it would tell
 * a host something about a number they typed.
 */
export function gapLines(rows: readonly GapStatusRow[] | null | undefined, full: boolean): HulcGapLine[] {
  return HULC_GAP_KINDS.map((kind) => {
    const row = (rows ?? []).find((r) => r.kind === kind);
    const line: HulcGapLine = {
      kind,
      counted: n(row?.counted),
      explained: n(row?.explained),
      missing: n(row?.missing),
    };
    if (full) line.added = n(row?.added);
    return line;
  });
}

export function toNightDetail(state: NightState, full: boolean): HulcNightDetail {
  const gaps = gapLines(state.gaps, full);
  const base = toNightSummary(state.night);
  const added = {
    connectCard: n(state.added.connect_card),
    hostAdded: n(state.added.host_added),
    afterTheNight: n(state.added.after_the_night),
  };
  return {
    ...base,
    counts: toCounts(state.counts),
    added: { total: added.connectCard + added.hostAdded + added.afterTheNight, ...added },
    gaps,
    canClose: base.status !== "closed" && gaps.every((line) => line.missing === 0),
  };
}
