/**
 * Pure view model for the Run sheet tab. The #832 payload carries lengths, not
 * clocks; the running times are worked out here.
 *
 * - during: from plan.startsAt, adding each length in plan order. Headers don't move the clock.
 * - pre: counted back from plan.startsAt, so the last pre item ends at the start.
 * - post: carries on from the end of the last during item.
 * - A null length (missing or 0) means no clock on that item, and every later
 *   item in the sequence (earlier, for pre) is approximate (≈).
 */
import type {
  RunSheet,
  RunSheetItem,
  RunSheetNote,
  RunSheetServicePosition,
} from "@/lib/missio/serve-join/pco-plan-items";
import type { PcoServiceTime } from "@/lib/missio/serve-join/pco-services";

export const SAST = "Africa/Johannesburg";

export type ClockCell = { at: string; approx: boolean } | null;

export type RunSheetRow =
  | { type: "header"; id: string; title: string }
  | {
      type: "item";
      id: string;
      title: string;
      sub: string | null;
      songKey: string | null;
      lengthLabel: string | null;
      clock: ClockCell;
      notes: RunSheetNote[];
    };

export type RunSheetSection = {
  position: RunSheetServicePosition;
  /** Null when PCO already has a header with the same title. */
  label: string | null;
  rows: RunSheetRow[];
};

export type RunSheetTimeLine = { label: string; value: string };

export type RunSheetModel = {
  dateLabel: string;
  title: string;
  seriesTitle: string | null;
  times: RunSheetTimeLine[];
  serviceMinutes: number | null;
  facts: RunSheetNote[];
  planNotes: RunSheetNote[];
  anyApprox: boolean;
  sections: RunSheetSection[];
  updatedLabel: string | null;
  fetchedLabel: string | null;
};

export const SECTION_LABELS: Record<RunSheetServicePosition, string> = {
  pre: "Before the service",
  during: "During the service",
  post: "After the service",
};

/** Plan-note categories lifted into chips under the title (Jack: no others). */
export const FACT_CATEGORIES = ["rooms", "rows"];

const HTML_TAG = /<\/?[^>]+>/g;
const EMAIL = /\b\S+@\S+\.\S+\b/g;
const PHONE = /(?:\+?\d[\d\s().-]{6,}\d)/g;
const CONTACT_URL = /https?:\/\/[^\s]+|www\.[^\s]+|wa\.me\/[^\s]+/gi;

/**
 * Render-time scrub for a PCO note category. Content is already scrubbed in
 * the loader; the category field was not. Strips HTML, emails, phones and
 * contact URLs, then falls back to "Note". Safe to call from the client view.
 */
export function sanitizeNoteCategory(value: string | null | undefined): string {
  const plain = String(value ?? "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(HTML_TAG, " ")
    .replace(/&[#\w]+;/g, " ")
    .replace(CONTACT_URL, " ")
    .replace(EMAIL, " ")
    .replace(PHONE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain && plain.length <= 48 ? plain : "Note";
}

function sanitizeNotes(notes: readonly RunSheetNote[]): RunSheetNote[] {
  return notes.map((note) => ({ ...note, category: sanitizeNoteCategory(note.category) }));
}

const clockFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: SAST,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function sastClock(ms: number): string {
  return clockFormat.format(new Date(ms));
}

export function sastDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: SAST, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso)
  );
}

/** "2 Dec 2026, 14:37 SAST". Null when the stamp is missing or unreadable. */
export function stampLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: SAST, day: "numeric", month: "short", year: "numeric" }).format(
    new Date(ms)
  );
  return `${day}, ${sastClock(ms)} SAST`;
}

/** "Sunday 6 December 2026". */
export function longDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  })
    .format(new Date(Date.UTC(y, m - 1, d)))
    .replace(",", "");
}

export function lengthLabel(seconds: number | null): string | null {
  if (seconds == null || !(seconds > 0)) return null;
  const minutes = Math.round(seconds / 60);
  return minutes < 1 ? "<1 min" : `${minutes} min`;
}

function hasLength(item: RunSheetItem): item is RunSheetItem & { lengthSeconds: number } {
  return typeof item.lengthSeconds === "number" && item.lengthSeconds > 0;
}

/** Clocks keyed by item id. Headers and null-length items get null. */
export function runningClocks(items: readonly RunSheetItem[], startsAt: string | null): Map<string, ClockCell> {
  const out = new Map<string, ClockCell>();
  const start = startsAt ? Date.parse(startsAt) : NaN;
  if (!Number.isFinite(start)) {
    for (const item of items) out.set(item.id, null);
    return out;
  }
  const of = (position: RunSheetServicePosition) =>
    items.filter((item) => item.servicePosition === position && item.kind !== "header");

  // pre: walk backwards from the start.
  let cursor = start;
  let broken = false;
  for (const item of [...of("pre")].reverse()) {
    if (!hasLength(item)) {
      out.set(item.id, null);
      broken = true;
      continue;
    }
    cursor -= item.lengthSeconds * 1000;
    out.set(item.id, { at: sastClock(cursor), approx: broken });
  }

  // during, then post from the end of during.
  cursor = start;
  broken = false;
  for (const position of ["during", "post"] as const) {
    for (const item of of(position)) {
      if (!hasLength(item)) {
        out.set(item.id, null);
        broken = true;
        continue;
      }
      out.set(item.id, { at: sastClock(cursor), approx: broken });
      cursor += item.lengthSeconds * 1000;
    }
  }
  for (const item of items) if (!out.has(item.id)) out.set(item.id, null);
  return out;
}

/** Sum of positive during lengths, in whole minutes. Null when there are none. */
export function serviceMinutes(items: readonly RunSheetItem[]): number | null {
  const seconds = items
    .filter((item) => item.servicePosition === "during" && item.kind !== "header" && hasLength(item))
    .reduce((sum, item) => sum + (item.lengthSeconds ?? 0), 0);
  return seconds > 0 ? Math.round(seconds / 60) : null;
}

const SHORT_DAY = new Intl.DateTimeFormat("en-GB", { timeZone: SAST, weekday: "short" });

function timeKindLabel(time: PcoServiceTime): string {
  if (time.kind === "service") return "Service";
  if (time.kind === "rehearsal") return "Rehearsal";
  return time.name?.trim() || "Other";
}

export function timeLines(times: readonly PcoServiceTime[], serviceDate: string): RunSheetTimeLine[] {
  return times.flatMap((time) => {
    const start = Date.parse(time.startsAt);
    if (!Number.isFinite(start)) return [];
    const end = time.endsAt ? Date.parse(time.endsAt) : NaN;
    const day = sastDate(time.startsAt) === serviceDate ? "" : `${SHORT_DAY.format(new Date(start))} `;
    const range = Number.isFinite(end) ? `${sastClock(start)}–${sastClock(end)}` : sastClock(start);
    return [{ label: timeKindLabel(time), value: `${day}${range}` }];
  });
}

function sameTitle(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function itemSub(item: RunSheetItem): string | null {
  if (item.kind === "song" && item.song) {
    const parts = [item.song.arrangementName, item.song.author].filter((part): part is string => Boolean(part?.trim()));
    if (parts.length) return parts.join(" · ");
  }
  return item.description?.trim() || null;
}

export function buildRunSheetModel(sheet: RunSheet): RunSheetModel {
  const { plan, items } = sheet;
  const clocks = runningClocks(items, plan.startsAt);
  const sections: RunSheetSection[] = [];
  for (const position of ["pre", "during", "post"] as const) {
    const inSection = items.filter((item) => item.servicePosition === position);
    if (!inSection.length) continue;
    const derived = SECTION_LABELS[position];
    const duplicate = inSection.some((item) => item.kind === "header" && sameTitle(item.title, derived));
    sections.push({
      position,
      label: duplicate ? null : derived,
      rows: inSection.map((item): RunSheetRow =>
        item.kind === "header"
          ? { type: "header", id: item.id, title: item.title }
          : {
              type: "item",
              id: item.id,
              title: item.title,
              sub: itemSub(item),
              songKey: item.kind === "song" ? item.song?.key?.trim() || null : null,
              lengthLabel: lengthLabel(item.lengthSeconds),
              clock: clocks.get(item.id) ?? null,
              notes: sanitizeNotes(item.notes),
            }
      ),
    });
  }
  const anyApprox = [...clocks.values()].some((cell) => cell?.approx);
  return {
    dateLabel: longDate(plan.serviceDate),
    title: plan.title?.trim() || plan.seriesTitle?.trim() || "Missio Sunday",
    seriesTitle: plan.title?.trim() ? plan.seriesTitle?.trim() || null : null,
    times: timeLines(plan.times, plan.serviceDate),
    serviceMinutes: serviceMinutes(items),
    facts: sanitizeNotes(plan.notes).filter((note) => FACT_CATEGORIES.includes(note.category.trim().toLowerCase())),
    planNotes: sanitizeNotes(plan.notes),
    anyApprox,
    sections,
    updatedLabel: stampLabel(plan.updatedAt),
    fetchedLabel: stampLabel(sheet.fetchedAt),
  };
}
