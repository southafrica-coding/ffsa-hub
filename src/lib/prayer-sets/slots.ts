// The grid cells created for each set date.

import {
  DEFAULT_SLOT_TEMPLATE,
  SECTIONS,
  THURSDAY_POSITIONS,
  type PrayerSetWeekday,
  type Section,
} from "./constants";

export type SlotTemplateEntry = { section: Section; position_id: string; count: number };
export type PlannedSlot = { section: Section; position_id: string; slot_index: number };

/** Thursdays (Worship in the Word) keep only worship leader, vocals and keys. */
export function isAllowedOnWeekday(weekday: PrayerSetWeekday, positionId: string): boolean {
  return weekday !== "thu" || (THURSDAY_POSITIONS as readonly string[]).includes(positionId);
}

/**
 * Validate a custom template (or fall back to the default). Unknown positions
 * and bad sections are rejected; counts are 1–20 (517/518 slot_index range).
 */
export function normaliseTemplate(
  raw: unknown,
  knownPositionIds: ReadonlySet<string>
): { ok: true; template: SlotTemplateEntry[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, template: DEFAULT_SLOT_TEMPLATE.map((t) => ({ ...t })) };
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 40) return { ok: false, error: "slot_template must be a non-empty list" };
  const out: SlotTemplateEntry[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    const section = (e as { section?: unknown })?.section;
    const position_id = (e as { position_id?: unknown })?.position_id;
    const count = (e as { count?: unknown })?.count ?? 1;
    if (typeof section !== "string" || !(SECTIONS as readonly string[]).includes(section)) {
      return { ok: false, error: "slot_template section must be leading or band" };
    }
    if (typeof position_id !== "string" || !knownPositionIds.has(position_id)) {
      return { ok: false, error: `Unknown position: ${String(position_id)}` };
    }
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 20) {
      return { ok: false, error: "slot_template count must be 1–20" };
    }
    const key = `${section}:${position_id}`;
    if (seen.has(key)) return { ok: false, error: `Duplicate template entry ${key}` };
    seen.add(key);
    out.push({ section: section as Section, position_id, count });
  }
  return { ok: true, template: out };
}

/** The cells for one date. Thursday cells outside WL / vocals / keys are dropped. */
export function slotsForWeekday(weekday: PrayerSetWeekday, template: ReadonlyArray<SlotTemplateEntry>): PlannedSlot[] {
  const out: PlannedSlot[] = [];
  for (const t of template) {
    if (!isAllowedOnWeekday(weekday, t.position_id)) continue;
    for (let i = 1; i <= t.count; i += 1) out.push({ section: t.section, position_id: t.position_id, slot_index: i });
  }
  return out;
}
