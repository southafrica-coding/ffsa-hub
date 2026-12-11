// Prayer set scheduling: the shapes the UI reads from /api/prayer-sets/**.
//
// Column and enum names follow migrations 516-518 (PR #878) exactly. The API
// routes are Hub Backend's (built in parallel), so every response goes through
// the normalisers in `api.ts`, which accept the documented shape and a couple
// of obvious variants rather than trusting one exact envelope.

export type EvaluationLevel = "devo" | "prayer_set" | "ministry_night" | "event";
export type Colour = "blue" | "red";
export type Weekday = "tue" | "wed" | "thu" | "fri";
export type RotationStatus = "draft" | "availability_open" | "building" | "final" | "archived";
export type Section = "leading" | "band";
export type AvailabilitySource = "hub" | "slack" | "manual" | "jaden_override";
export type SubRequestStatus = "open" | "claimed" | "filled" | "cancelled";

/** prayer_set_positions (seeded in 516). */
export type Position = {
  id: string;
  label: string;
  is_optional: boolean;
  sort_order: number;
};

/** prayer_set_people: one row per eligible person, with or without a Hub account. */
export type Person = {
  id: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
  in_pco: boolean;
  eligible: boolean;
  evaluation_level: EvaluationLevel | null;
  cleared_positions: string[];
  current_team: string | null;
  /** Manager-only. The list endpoint is manager-only, so it is shown there. */
  carry_over_notes: string | null;
};

/** prayer_set_rotation_dates. */
export type RotationDate = {
  id: string;
  set_date: string; // YYYY-MM-DD
  weekday: Weekday;
  colour: Colour;
};

/** prayer_set_rotations. */
export type Rotation = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  week1_colour: Colour;
  status: RotationStatus;
  form_opens_at: string | null;
  form_closes_at: string | null;
  reminder_days_before: number[];
  gate_enabled: boolean;
  finalized_at: string | null;
  dates: RotationDate[];
  /** The list endpoint sends a count instead of the dates themselves. */
  date_count: number;
};

/** A date range a person is away, inclusive. Sent to the API as {start, end}. */
export type AwayRange = { start: string; end: string };

/** prayer_set_availability (the answer itself). */
export type Availability = {
  can_serve: boolean;
  current_team: string | null;
  available_days: Weekday[];
  positions: string[];
  away_note: string | null;
  away_ranges: AwayRange[];
  frequency: string | null;
  occasional_mondays: boolean;
  commitment_accepted: boolean;
  concerns: string | null;
  source: AvailabilitySource;
  submitted_at: string | null;
};

/** One line in the manager's Answers tab: a list person and their answer, if any. */
export type AnswerRow = {
  person_id: string;
  display_name: string;
  email: string | null;
  linked: boolean;
  evaluation_level: EvaluationLevel | null;
  cleared_positions: string[];
  availability: Availability | null;
};

/** prayer_set_slots, one cell of the grid. */
export type Slot = {
  id: string;
  date_id: string;
  section: Section;
  position_id: string;
  slot_index: number;
  person_id: string | null;
  is_open: boolean;
  /** Filled in by the grid endpoint. */
  person_name: string | null;
};

/** One choice in a Builder select: free that day and cleared (or in training) for the position. */
export type SlotOption = {
  person_id: string;
  display_name: string;
  evaluation_level: EvaluationLevel | null;
  training: boolean;
};

/** A person as the Builder sees them: list row plus what they said they can do. */
export type GridPerson = {
  id: string;
  display_name: string;
  evaluation_level: EvaluationLevel | null;
  cleared_positions: string[];
  /** null when they have not answered for this rotation. */
  availability: Pick<Availability, "can_serve" | "available_days" | "positions" | "away_ranges"> | null;
};

export type Grid = {
  dates: RotationDate[];
  positions: Position[];
  slots: Slot[];
  /** Hub Backend's per-cell candidates (optionsBySlotId). Preferred when present. */
  options: Record<string, SlotOption[]> | null;
  /** Fallback when options aren't sent: people + their answers, filtered here. */
  people: GridPerson[];
};

/** Someone who could sub for a position on a date. */
export type SubCandidate = {
  person_id: string;
  display_name: string;
  evaluation_level: EvaluationLevel | null;
  training: boolean;
};

export type SubRequest = {
  id: string;
  rotation_id: string;
  slot_id: string;
  status: SubRequestStatus;
  reason: string | null;
  set_date: string | null;
  position_id: string | null;
  requested_by_name: string | null;
  person_name: string | null;
  claimed_by_name: string | null;
  created_at: string | null;
};

/** One row from GET /api/prayer-sets/availability/pending (the gate). */
export type PendingRotation = {
  rotation_id: string;
  rotation_name: string;
  start_date: string | null;
  end_date: string | null;
  form_closes_at: string | null;
};
