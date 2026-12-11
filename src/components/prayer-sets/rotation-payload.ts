/**
 * Payloads for creating a rotation (POST) and saving its settings (PATCH).
 * Pure, so the rules below can be unit-tested.
 *
 * PATCH rule (review M1): Hub Backend (#879) re-plans the set dates whenever a
 * PATCH carries `dates` or `week1_colour`. When `dates` is missing it re-plans
 * from the stored dates WITHOUT their colours, so any Blue/Red swap made by
 * hand is lost, and weeks after a skipped week can flip. So:
 *   - `week1_colour` is only sent when it actually changed;
 *   - whenever `week1_colour` is sent, `dates` goes with it, each date with
 *     its explicit colour, so the re-plan keeps what Jaden chose;
 *   - otherwise `dates` is only sent when the dates themselves changed,
 *     because replacing them rebuilds their cells.
 * Hub Backend takes dates as { date, colour }.
 */

import { dayInputToTs } from "./format";
import type { Colour, Rotation, RotationStatus } from "./types";

export type PayloadDate = { date: string; colour: Colour };

export type RotationPayloadDraft = {
  name: string;
  start_date: string;
  end_date: string;
  week1_colour: Colour;
  /** Dates as edited: `on` false means the date was left out. */
  dates: { set_date: string; colour: Colour; on: boolean }[];
  form_opens: string;
  form_closes: string;
  reminder_days_before: number[];
  gate_enabled: boolean;
  status: RotationStatus;
};

/** The kept dates of a draft, in the { date, colour } shape the API takes. */
export function keptDates(draft: RotationPayloadDraft): PayloadDate[] {
  return draft.dates.filter((x) => x.on).map((x) => ({ date: x.set_date, colour: x.colour }));
}

function common(draft: RotationPayloadDraft) {
  return {
    name: draft.name.trim(),
    start_date: draft.start_date,
    end_date: draft.end_date,
    form_opens_at: draft.form_opens ? dayInputToTs(draft.form_opens, "start") : null,
    form_closes_at: draft.form_closes ? dayInputToTs(draft.form_closes, "end") : null,
    reminder_days_before: [...draft.reminder_days_before].sort((a, b) => b - a),
    gate_enabled: draft.gate_enabled,
  };
}

/** Body for POST /api/prayer-sets/rotations. */
export function buildRotationCreate(draft: RotationPayloadDraft) {
  return { ...common(draft), week1_colour: draft.week1_colour, dates: keptDates(draft) };
}

/** Body for PATCH /api/prayer-sets/rotations/[id]. */
export function buildRotationPatch(original: Pick<Rotation, "week1_colour" | "dates">, draft: RotationPayloadDraft) {
  const dates = keptDates(draft);
  const stored = original.dates.map((x) => ({ date: x.set_date, colour: x.colour }));
  const colourChanged = draft.week1_colour !== original.week1_colour;
  const datesChanged = JSON.stringify(dates) !== JSON.stringify(stored);
  return {
    ...common(draft),
    status: draft.status,
    ...(colourChanged ? { week1_colour: draft.week1_colour } : {}),
    ...(colourChanged || datesChanged ? { dates } : {}),
  };
}
