// Prayer Set Scheduling (Jaden Scholtz) — shared constants.
//
// Every value here mirrors a CHECK constraint or seed row in migrations
// 516–518 (PR #878). Keep them in step with the schema: the database is the
// final word, these only let the API reject bad input with a clear 400 before
// Postgres does.

/** Set days. Prayer sets run Tue–Fri; Mondays are not scheduled here. */
export const PRAYER_SET_WEEKDAYS = ["tue", "wed", "thu", "fri"] as const;
export type PrayerSetWeekday = (typeof PRAYER_SET_WEEKDAYS)[number];

/** ISO weekday (Mon = 1 … Sun = 7) → the text the schema stores. */
export const ISO_WEEKDAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type IsoWeekdayName = (typeof ISO_WEEKDAY_NAMES)[number];

export const WEEKDAY_LABELS: Record<PrayerSetWeekday, string> = {
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
};
export const WEEKDAY_SHORT: Record<PrayerSetWeekday, string> = {
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
};

export const COLOURS = ["blue", "red"] as const;
export type Colour = (typeof COLOURS)[number];

export const ROTATION_STATUSES = ["draft", "availability_open", "building", "final", "archived"] as const;
export type RotationStatus = (typeof ROTATION_STATUSES)[number];

export const EVALUATION_LEVELS = ["devo", "prayer_set", "ministry_night", "event"] as const;
export type EvaluationLevel = (typeof EVALUATION_LEVELS)[number];

/** prayer_set_availability.source. Members may only write 'hub' (517 RLS). */
export const AVAILABILITY_SOURCES = ["hub", "slack", "manual", "jaden_override"] as const;
export type AvailabilitySource = (typeof AVAILABILITY_SOURCES)[number];
/** What a manager may record on someone's behalf. */
export const MANAGER_AVAILABILITY_SOURCES = ["slack", "manual", "jaden_override"] as const;
export type ManagerAvailabilitySource = (typeof MANAGER_AVAILABILITY_SOURCES)[number];

export const SECTIONS = ["leading", "band"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABELS: Record<Section, string> = {
  leading: "Worship Leading",
  band: "Band",
};

export const SUB_REQUEST_STATUSES = ["open", "claimed", "filled", "cancelled"] as const;
export type SubRequestStatus = (typeof SUB_REQUEST_STATUSES)[number];

/** prayer_room_qualifications.state values that clear someone for a seat. */
export const CLEARING_QUAL_STATES = ["signed_off", "in_training"] as const;
export type QualState = "not_evaluated" | "in_training" | "signed_off";

/**
 * Thursdays are Worship in the Word (from Q1 2027): worship leader, vocals and
 * keys only — no MD, cajon, acoustic, bass or violin.
 */
export const THURSDAY_POSITIONS = ["worship_leader", "vocals", "keys"] as const;
export const THURSDAY_NAME = "Worship in the Word";

/**
 * The standard lineup cells for one set date, in display order. Tue/Wed/Fri:
 * WL + 2 vocals (Worship Leading), then the band. Positions are the ids seeded
 * by migration 516 (prayer_set_positions).
 */
export const DEFAULT_SLOT_TEMPLATE: ReadonlyArray<{ section: Section; position_id: string; count: number }> = [
  { section: "leading", position_id: "worship_leader", count: 1 },
  { section: "leading", position_id: "vocals", count: 2 },
  { section: "band", position_id: "acoustic", count: 1 },
  { section: "band", position_id: "keys", count: 1 },
  { section: "band", position_id: "bass_guitar", count: 1 },
  { section: "band", position_id: "cajon", count: 1 },
  { section: "band", position_id: "md", count: 1 },
  { section: "band", position_id: "violin", count: 1 },
];

/** Hard cap on dates in one rotation (a quarter is ~50 set days). */
export const MAX_ROTATION_DATES = 120;

/** Where members fill in the availability form (built by Hub UI). */
export function availabilityFormPath(rotationId: string): string {
  return `/prayer-room/scheduling/availability/${rotationId}`;
}

/**
 * Hub accounts that get the sub-request Slack DMs. Defaults to Jaden Scholtz,
 * the same Hub user id migration 516 grants prayer_set.schedule to; override
 * with PRAYER_SET_SUB_NOTIFY_USER_IDS (comma-separated Hub user ids).
 * Worship leaders are deliberately NOT notified automatically.
 */
export const JADEN_USER_ID = "3faec837-0db3-4809-9872-b865195ae24e";
export function subNotifyUserIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = (env.PRAYER_SET_SUB_NOTIFY_USER_IDS ?? "").trim();
  if (!raw) return [JADEN_USER_ID];
  return [...new Set(raw.split(",").map((s) => s.trim()).filter((s) => UUID_RE.test(s)))];
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The columns any member-facing read of prayer_set_people may select. Never carry_over_notes. */
export const MEMBER_PERSON_COLUMNS = "id, user_id, display_name, eligible, current_team";
/** Manager reads of prayer_set_people. */
export const MANAGER_PERSON_COLUMNS =
  "id, user_id, display_name, email, pco_person_id, in_pco, eligible, evaluation_level, cleared_positions, current_team, carry_over_notes, added_by, created_at, updated_at";
/** prayer_set_availability columns (manager reads, and a member reading their own row). */
export const AVAILABILITY_COLUMNS =
  "id, rotation_id, person_id, can_serve, current_team, available_days, positions, away_note, away_ranges, frequency, occasional_mondays, commitment_accepted, concerns, source, submitted_at, entered_by, reminder_sent_at, created_at, updated_at";
