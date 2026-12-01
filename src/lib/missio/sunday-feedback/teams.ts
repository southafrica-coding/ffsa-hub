/**
 * Team-specific optional questions.
 *
 * Tech (Audio/Visual) is taken exactly from the Option B mockup
 * (`av_quality`, `equipment`). The other eight teams have no official
 * copy in the mockups or Data’s PR_BODY — these drafts follow the same
 * shape (optional 1–5 scale + optional note) and are flagged in the
 * UI PR for Jack / Backend to confirm.
 */
export type SundayFeedbackTeamKind =
  | "tech-team"
  | "setup-and-set-down"
  | "welcoming"
  | "kids-church"
  | "intercession"
  | "hospitality"
  | "worship"
  | "service-leaders"
  | "host";

export type TeamScaleField = {
  kind: "scale";
  key: string;
  label: string;
  optional: true;
  low: string;
  high: string;
};

export type TeamTextField = {
  kind: "text";
  key: string;
  label: string;
  optional: true;
  placeholder: string;
};

export type TeamQuestionField = TeamScaleField | TeamTextField;

export type SundayFeedbackTeamCopy = {
  kind: SundayFeedbackTeamKind;
  /** Chip and lede, e.g. "Audio/Visual". */
  displayName: string;
  /** "the Audio/Visual team" in the thanks line. */
  thanksName: string;
  heading: string;
  fields: readonly TeamQuestionField[];
};

const TEAMS: Record<SundayFeedbackTeamKind, SundayFeedbackTeamCopy> = {
  "tech-team": {
    kind: "tech-team",
    displayName: "Audio/Visual",
    thanksName: "the Audio/Visual team",
    heading: "For the tech team",
    fields: [
      {
        kind: "scale",
        key: "av_quality",
        label: "How was the sound and visuals in the room?",
        optional: true,
        low: "Rough",
        high: "Clear",
      },
      {
        kind: "text",
        key: "equipment",
        label: "Any equipment issues?",
        optional: true,
        placeholder: "Mics, desk, slides, livestream, or something that failed.",
      },
    ],
  },
  "setup-and-set-down": {
    kind: "setup-and-set-down",
    displayName: "Setup",
    thanksName: "the setup team",
    heading: "For the setup team",
    fields: [
      {
        kind: "scale",
        key: "setup_ready",
        label: "How ready was the room before people arrived?",
        optional: true,
        low: "Late",
        high: "Ready",
      },
      {
        kind: "text",
        key: "setup_notes",
        label: "Anything about set-up or pack-down?",
        optional: true,
        placeholder: "Timing, rooms, furniture, or something that was missing.",
      },
    ],
  },
  welcoming: {
    kind: "welcoming",
    displayName: "Ushers",
    thanksName: "the ushers",
    heading: "For the ushers",
    fields: [
      {
        kind: "scale",
        key: "welcome_feel",
        label: "How did the welcome at the door feel?",
        optional: true,
        low: "Cold",
        high: "Warm",
      },
      {
        kind: "text",
        key: "welcome_notes",
        label: "Anything about arrival, seating, or newcomers?",
        optional: true,
        placeholder: "Queues, seating, first-timers, or something we should tighten.",
      },
    ],
  },
  "kids-church": {
    kind: "kids-church",
    displayName: "Kids Ministry",
    thanksName: "the kids ministry team",
    heading: "For kids ministry",
    fields: [
      {
        kind: "scale",
        key: "kids_session",
        label: "How did the kids’ session go?",
        optional: true,
        low: "Tough",
        high: "Great",
      },
      {
        kind: "text",
        key: "kids_notes",
        label: "Anything about the children or the room?",
        optional: true,
        placeholder: "Ratios, a child who needed care, or something that ran short.",
      },
    ],
  },
  intercession: {
    kind: "intercession",
    displayName: "Intercession",
    thanksName: "the intercession team",
    heading: "For the intercession team",
    fields: [
      {
        kind: "scale",
        key: "prayer_cover",
        label: "How covered did the service feel in prayer?",
        optional: true,
        low: "Thin",
        high: "Covered",
      },
      {
        kind: "text",
        key: "prayer_notes",
        label: "Anything the pastors should be praying into?",
        optional: true,
        placeholder: "A burden, a person, or something to keep praying for.",
      },
    ],
  },
  hospitality: {
    kind: "hospitality",
    displayName: "Hospitality",
    thanksName: "the hospitality team",
    heading: "For the hospitality team",
    fields: [
      {
        kind: "scale",
        key: "hospitality_flow",
        label: "How did tea and connection after the service go?",
        optional: true,
        low: "Stretched",
        high: "Easy",
      },
      {
        kind: "text",
        key: "hospitality_notes",
        label: "Anything about food, space, or welcome after?",
        optional: true,
        placeholder: "Supplies, queues, or a table that needed a host.",
      },
    ],
  },
  worship: {
    kind: "worship",
    displayName: "Worship",
    thanksName: "the worship team",
    heading: "For the worship team",
    fields: [
      {
        kind: "scale",
        key: "worship_flow",
        label: "How did sung worship sit in the room?",
        optional: true,
        low: "Uneven",
        high: "Together",
      },
      {
        kind: "text",
        key: "worship_notes",
        label: "Anything about the set, cues, or the team?",
        optional: true,
        placeholder: "Keys, timing, in-ears, or a moment that lagged.",
      },
    ],
  },
  "service-leaders": {
    kind: "service-leaders",
    displayName: "Service Leaders",
    thanksName: "the service leaders",
    heading: "For the service leaders",
    fields: [
      {
        kind: "scale",
        key: "service_flow",
        label: "How did the service flow from start to finish?",
        optional: true,
        low: "Choppy",
        high: "Smooth",
      },
      {
        kind: "text",
        key: "service_notes",
        label: "Anything about cues, timing, or handovers?",
        optional: true,
        placeholder: "Transitions, length, or a cue that was missed.",
      },
    ],
  },
  host: {
    kind: "host",
    displayName: "Host",
    thanksName: "the hosts",
    heading: "For the hosts",
    fields: [
      {
        kind: "scale",
        key: "host_care",
        label: "How did hosting people before and after go?",
        optional: true,
        low: "Thin",
        high: "Present",
      },
      {
        kind: "text",
        key: "host_notes",
        label: "Anyone or anything to flag from hosting?",
        optional: true,
        placeholder: "A new person, a conversation, or a gap on the floor.",
      },
    ],
  },
};

export const SUNDAY_FEEDBACK_TEAM_KINDS = Object.keys(TEAMS) as SundayFeedbackTeamKind[];

export function teamCopy(kind: SundayFeedbackTeamKind): SundayFeedbackTeamCopy {
  return TEAMS[kind];
}

const HUB_ID: Record<string, SundayFeedbackTeamKind> = {
  "tech-team": "tech-team",
  "setup-and-set-down": "setup-and-set-down",
  welcoming: "welcoming",
  "kids-church": "kids-church",
  intercession: "intercession",
  hospitality: "hospitality",
};

const NAME_ALIASES: Array<{ kind: SundayFeedbackTeamKind; names: string[] }> = [
  { kind: "tech-team", names: ["audio/visual", "audio / visual", "tech team", "tech"] },
  { kind: "setup-and-set-down", names: ["setup/teardown team", "setup and set down", "setup/teardown", "setup"] },
  { kind: "welcoming", names: ["ushers", "welcoming"] },
  { kind: "kids-church", names: ["kids ministry", "kids church", "kids"] },
  { kind: "intercession", names: ["intercession", "intercession (prayer)"] },
  { kind: "hospitality", names: ["hospitality"] },
  { kind: "worship", names: ["worship team", "worship"] },
  { kind: "service-leaders", names: ["service leaders"] },
  { kind: "host", names: ["host", "service host"] },
];

function normName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim();
}

export function resolveTeamKind(input: {
  hubTeamId?: string | null;
  pcoTeamName?: string | null;
}): SundayFeedbackTeamKind | null {
  const hub = input.hubTeamId?.trim() ?? "";
  if (hub && HUB_ID[hub]) return HUB_ID[hub];
  const name = input.pcoTeamName ? normName(input.pcoTeamName) : "";
  if (!name) return null;
  for (const row of NAME_ALIASES) {
    if (row.names.includes(name)) return row.kind;
  }
  return null;
}

export function genericTeamLabel(input: { pcoTeamName?: string | null; hubTeamId?: string | null }): string {
  const named = input.pcoTeamName?.trim();
  if (named) return named;
  return "team";
}

export const ALLOWED_TEAM_ANSWER_KEYS: Record<SundayFeedbackTeamKind, readonly string[]> = {
  "tech-team": ["av_quality", "equipment"],
  "setup-and-set-down": ["setup_ready", "setup_notes"],
  welcoming: ["welcome_feel", "welcome_notes"],
  "kids-church": ["kids_session", "kids_notes"],
  intercession: ["prayer_cover", "prayer_notes"],
  hospitality: ["hospitality_flow", "hospitality_notes"],
  worship: ["worship_flow", "worship_notes"],
  "service-leaders": ["service_flow", "service_notes"],
  host: ["host_care", "host_notes"],
};
