// AI handoff export of a FINAL rotation.
//
// The Hub does not push to Planning Center or send any scheduling email: Jaden
// downloads this and hands it to the AI that sets up the Planning Center
// templates/plans and sends from pw@. Three shapes of the same data:
//
//   md    mirrors Jaden's sheet: a "Teams" section (one table per team —
//         weekday × colour — with a column per date) and a "By Date" section.
//   csv   one row per cell: date, colour, day, section, position, person.
//   json  structured: rotation, positions, teams[], by_date[].
//
// Cell text follows Jaden's sheet rules: an empty cell marked open reads
// "OPEN"; an empty OPTIONAL position (bass, violin) stays blank, never "OPEN"
// (OPEN reads as a gap). carry_over_notes are never included.

import {
  PRAYER_SET_WEEKDAYS,
  SECTIONS,
  SECTION_LABELS,
  THURSDAY_NAME,
  WEEKDAY_LABELS,
  WEEKDAY_SHORT,
  type Colour,
  type PrayerSetWeekday,
  type Section,
} from "./constants";
import { toCsv } from "./csv";
import { dateLabel, shortDateLabel } from "./dates";

export type ExportRotation = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  week1_colour: string;
  status: string;
  finalized_at: string | null;
};
export type ExportDate = { id: string; set_date: string; weekday: string; colour: string };
export type ExportPosition = { id: string; label: string; is_optional: boolean; sort_order: number };
export type ExportSlot = {
  id: string;
  date_id: string;
  section: string;
  position_id: string;
  slot_index: number;
  person_id: string | null;
  is_open: boolean;
};
export type ExportPerson = { id: string; display_name: string; email: string | null; pco_person_id: string | null };

export type ExportInput = {
  rotation: ExportRotation;
  dates: ExportDate[];
  positions: ExportPosition[];
  slots: ExportSlot[];
  people: Map<string, ExportPerson>;
  generatedAt: string;
};

type Cell = {
  section: Section;
  position_id: string;
  position_label: string;
  slot_index: number;
  /** "Vocals 2" when a position has more than one cell that day. */
  label: string;
  person: { id: string; name: string; email: string | null; pco_person_id: string | null } | null;
  open: boolean;
  optional: boolean;
  text: string;
};

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function teamLabel(weekday: string, colour: string): string {
  const day = WEEKDAY_SHORT[weekday as PrayerSetWeekday] ?? weekday;
  return `${day} (${capitalise(colour)})${weekday === "thu" ? ` — ${THURSDAY_NAME}` : ""}`;
}

function buildCells(input: ExportInput) {
  const posById = new Map(input.positions.map((p) => [p.id, p]));
  const sectionOrder = (s: string) => SECTIONS.indexOf(s as Section);
  const byDate = new Map<string, ExportSlot[]>();
  for (const s of input.slots) {
    if (!byDate.has(s.date_id)) byDate.set(s.date_id, []);
    byDate.get(s.date_id)!.push(s);
  }
  const cellsByDate = new Map<string, Cell[]>();
  for (const d of input.dates) {
    const slots = (byDate.get(d.id) ?? []).sort(
      (a, b) =>
        sectionOrder(a.section) - sectionOrder(b.section) ||
        (posById.get(a.position_id)?.sort_order ?? 0) - (posById.get(b.position_id)?.sort_order ?? 0) ||
        a.slot_index - b.slot_index
    );
    const perPosition = new Map<string, number>();
    for (const s of slots) perPosition.set(`${s.section}:${s.position_id}`, (perPosition.get(`${s.section}:${s.position_id}`) ?? 0) + 1);
    cellsByDate.set(
      d.id,
      slots.map((s) => {
        const pos = posById.get(s.position_id);
        const label = pos?.label ?? s.position_id;
        const many = (perPosition.get(`${s.section}:${s.position_id}`) ?? 0) > 1;
        const person = s.person_id ? input.people.get(s.person_id) : undefined;
        const optional = !!pos?.is_optional;
        const text = person ? person.display_name : s.is_open && !optional ? "OPEN" : "";
        return {
          section: s.section as Section,
          position_id: s.position_id,
          position_label: label,
          slot_index: s.slot_index,
          label: many ? `${label} ${s.slot_index}` : label,
          person: person
            ? { id: person.id, name: person.display_name, email: person.email, pco_person_id: person.pco_person_id }
            : null,
          open: !person && s.is_open,
          optional,
          text,
        };
      })
    );
  }
  return cellsByDate;
}

function teamsOf(input: ExportInput) {
  const order = (d: ExportDate) => PRAYER_SET_WEEKDAYS.indexOf(d.weekday as PrayerSetWeekday);
  const teams = new Map<string, { weekday: string; colour: string; dates: ExportDate[] }>();
  for (const d of [...input.dates].sort((a, b) => a.set_date.localeCompare(b.set_date))) {
    const key = `${d.weekday}-${d.colour}`;
    if (!teams.has(key)) teams.set(key, { weekday: d.weekday, colour: d.colour, dates: [] });
    teams.get(key)!.dates.push(d);
  }
  // Blue then Red; Tue → Fri within each (the order of Jaden's 8 templates).
  return [...teams.entries()]
    .sort(([, a], [, b]) => (a.colour === b.colour ? 0 : a.colour === "blue" ? -1 : 1) || order(a.dates[0]) - order(b.dates[0]))
    .map(([key, t]) => ({ key, ...t }));
}

export function buildExportJson(input: ExportInput) {
  const cells = buildCells(input);
  const sortedDates = [...input.dates].sort((a, b) => a.set_date.localeCompare(b.set_date));
  const strip = (c: Cell) => ({
    section: c.section,
    position_id: c.position_id,
    position: c.label,
    slot_index: c.slot_index,
    person: c.person,
    open: c.open,
    optional: c.optional,
  });
  return {
    format: "ffsa-prayer-set-rotation/v1",
    generated_at: input.generatedAt,
    note: "Final rotation exported from the FFSA Hub for the AI handoff. The Hub does not update Planning Center or send schedule emails.",
    rotation: input.rotation,
    positions: [...input.positions].sort((a, b) => a.sort_order - b.sort_order),
    teams: teamsOf(input).map((t) => ({
      key: t.key,
      label: teamLabel(t.weekday, t.colour),
      weekday: t.weekday,
      colour: t.colour,
      worship_in_the_word: t.weekday === "thu",
      dates: t.dates.map((d) => ({ date: d.set_date, cells: (cells.get(d.id) ?? []).map(strip) })),
    })),
    by_date: sortedDates.map((d) => ({
      date: d.set_date,
      weekday: d.weekday,
      colour: d.colour as Colour,
      team: teamLabel(d.weekday, d.colour),
      worship_in_the_word: d.weekday === "thu",
      cells: (cells.get(d.id) ?? []).map(strip),
    })),
  };
}

export function buildExportCsv(input: ExportInput): string {
  const cells = buildCells(input);
  const rows: unknown[][] = [];
  for (const d of [...input.dates].sort((a, b) => a.set_date.localeCompare(b.set_date))) {
    for (const c of cells.get(d.id) ?? []) {
      rows.push([
        d.set_date,
        d.colour,
        WEEKDAY_LABELS[d.weekday as PrayerSetWeekday] ?? d.weekday,
        SECTION_LABELS[c.section] ?? c.section,
        c.label,
        c.text,
      ]);
    }
  }
  return toCsv(["date", "colour", "day", "section", "position", "person"], rows);
}

function mdEscape(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function buildExportMarkdown(input: ExportInput): string {
  const cells = buildCells(input);
  const r = input.rotation;
  const out: string[] = [];
  out.push(`# ${mdEscape(r.name)} (Final)`);
  out.push("");
  out.push(`- Dates: ${dateLabel(r.start_date)} to ${dateLabel(r.end_date)}`);
  out.push(`- Week 1 colour: ${capitalise(r.week1_colour)}`);
  if (r.finalized_at) out.push(`- Finalised: ${r.finalized_at}`);
  out.push(`- Exported from the FFSA Hub: ${input.generatedAt}`);
  out.push(`- Thursdays are ${THURSDAY_NAME}: worship leader, vocals and keys only.`);
  out.push("");
  out.push("## Teams");
  for (const t of teamsOf(input)) {
    out.push("");
    out.push(`### ${WEEKDAY_LABELS[t.weekday as PrayerSetWeekday] ?? t.weekday} (${capitalise(t.colour)})${t.weekday === "thu" ? ` — ${THURSDAY_NAME}` : ""}`);
    out.push("");
    // Rows: the union of the team's cells (section + position + index), in order.
    const rowKeys: { key: string; section: Section; label: string }[] = [];
    for (const d of t.dates) {
      for (const c of cells.get(d.id) ?? []) {
        const key = `${c.section}:${c.position_id}:${c.slot_index}`;
        if (!rowKeys.some((k) => k.key === key)) rowKeys.push({ key, section: c.section, label: c.label });
      }
    }
    out.push(`| Section | Position | ${t.dates.map((d) => shortDateLabel(d.set_date)).join(" | ")} |`);
    out.push(`| --- | --- | ${t.dates.map(() => "---").join(" | ")} |`);
    for (const k of rowKeys) {
      const vals = t.dates.map((d) => {
        const c = (cells.get(d.id) ?? []).find((x) => `${x.section}:${x.position_id}:${x.slot_index}` === k.key);
        return mdEscape(c?.text ?? "");
      });
      out.push(`| ${SECTION_LABELS[k.section]} | ${mdEscape(k.label)} | ${vals.join(" | ")} |`);
    }
  }
  out.push("");
  out.push("## By Date");
  for (const d of [...input.dates].sort((a, b) => a.set_date.localeCompare(b.set_date))) {
    out.push("");
    out.push(`### ${dateLabel(d.set_date)} — ${capitalise(d.colour)}${d.weekday === "thu" ? ` — ${THURSDAY_NAME}` : ""}`);
    for (const section of SECTIONS) {
      const sc = (cells.get(d.id) ?? []).filter((c) => c.section === section);
      if (sc.length === 0) continue;
      out.push("");
      out.push(`**${SECTION_LABELS[section]}**`);
      for (const c of sc) out.push(`- ${mdEscape(c.label)}: ${mdEscape(c.text) || "—"}`);
    }
  }
  out.push("");
  return out.join("\n");
}
