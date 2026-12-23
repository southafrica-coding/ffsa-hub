// Which write saves this week's scorecard number.
// l10_measurable_values has UNIQUE (measurable_id, week_start), so POSTing a
// week that already has a row returns 409. #901's history entries carry no
// value id, so the existing row's id is looked up in the team detail's
// measurable_values (which include id).

import type { L10MeasurableValue } from "./types";

export type ScorecardWrite =
  | { method: "PATCH"; id: string; body: { value: number | null; note?: string | null } }
  | {
      method: "POST";
      body: { measurable_id: string; week_start: string; value: number | null; note?: string | null };
    };

/** The stored row for this measurable and week, or null when the week has none yet. */
export function existingValueId(
  values: readonly L10MeasurableValue[],
  measurableId: string,
  weekStart: string
): string | null {
  const row = values.find((v) => v.measurable_id === measurableId && v.week_start === weekStart);
  return row && typeof row.id === "string" && row.id.length > 0 ? row.id : null;
}

export function planScorecardWrite(
  values: readonly L10MeasurableValue[],
  input: { measurable_id: string; week_start: string; value: number | null; note?: string | null }
): ScorecardWrite {
  const id = existingValueId(values, input.measurable_id, input.week_start);
  if (id) {
    return {
      method: "PATCH",
      id,
      body: { value: input.value, ...(input.note !== undefined ? { note: input.note } : {}) },
    };
  }
  return {
    method: "POST",
    body: {
      measurable_id: input.measurable_id,
      week_start: input.week_start,
      value: input.value,
      ...(input.note !== undefined ? { note: input.note } : {}),
    },
  };
}
