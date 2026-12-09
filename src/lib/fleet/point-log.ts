// "Log a result" on one point (Gideon, 30 Nov 2026): on a vehicle's Condition tab, tap any
// checklist point and record what it is now (OK, Monitor, Fix now or N/A) with the date,
// who checked it, a note and photos, without doing a whole inspection. The point takes the
// new result until the next inspection that checks it, exactly like an inspection result;
// the log itself is kept for good (fleet_point_logs, migration 444) for the History tab.
// It isn't an inspection, so it doesn't count as the weekly or monthly check (the rules
// read lastCheck, which this never touches).

import { autoStatus, toNum, type Measure } from "./inspection";
import type { ChecklistItem, ConditionEntry, ISODate, PointState } from "./rules/types";

export const LOG_LIMITS = { by: 80, note: 500, photos: 6 };
export const LOG_RESULTS: PointState[] = ["ok", "mon", "fix", "na"];

export type LogInput = {
  itemId: string;
  /** Picked by the user; for a measured point with a value it's worked out from the value. */
  result?: string | null;
  value?: unknown;
  note?: string;
  date: string;
  by: string;
  photos?: unknown;
};

const isPhotoId = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{32}$/.test(x);

/** The result a measured point gets from its value, as on the inspection form. */
export function loggedResult(item: Pick<ChecklistItem, "m"> | undefined, value: unknown, picked?: string | null): PointState | null {
  const auto = autoStatus(item?.m as Measure | undefined, value);
  if (auto) return auto;
  return LOG_RESULTS.includes(picked as PointState) ? (picked as PointState) : null;
}

/** The point's new condition, or why it can't be saved. */
export function logEntry(
  prev: ConditionEntry | undefined,
  item: Pick<ChecklistItem, "t" | "m"> | undefined,
  input: LogInput,
  today: ISODate,
  recordedBy: string | null,
  now = new Date().toISOString()
): { entry: ConditionEntry; value: number | null } | { error: string } {
  if (!item) return { error: "That point isn’t on the checklist." };
  const value = item.m ? toNum(input.value) : null;
  if (item.m && input.value !== undefined && input.value !== null && input.value !== "" && value === null) return { error: "Enter the measurement as a number." };
  const s = loggedResult(item, value, input.result);
  if (!s) return { error: "Choose OK, Monitor, Fix now or N/A." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { error: "Enter the date it was checked." };
  if (input.date > today) return { error: "The date can’t be in the future." };
  if (prev?.d && input.date < prev.d) return { error: `This point has a newer result, from ${prev.d}. Log a date on or after it.` };
  const by = (input.by || "").trim();
  const note = (input.note || "").trim();
  if (!by) return { error: "Say who checked it." };
  if ((s === "fix" || s === "mon") && !note) return { error: "Say what you found." };
  if (by.length > LOG_LIMITS.by || note.length > LOG_LIMITS.note) return { error: "Keep it short." };
  const photos = Array.isArray(input.photos) ? input.photos.filter(isPhotoId) : [];
  if (photos.length > LOG_LIMITS.photos) return { error: `Up to ${LOG_LIMITS.photos} photos.` };
  return {
    value,
    entry: {
      s,
      d: input.date,
      ...(value !== null ? { v: value } : {}),
      n: note,
      p: photos,
      t: prev?.t || item.t,
      l: { by, recordedBy, recordedAt: now, was: { s: prev?.s, d: prev?.d, n: prev?.n, i: prev?.i } },
    },
  };
}
