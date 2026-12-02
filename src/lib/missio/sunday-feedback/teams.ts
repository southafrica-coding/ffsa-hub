/**
 * Team-specific optional questions.
 *
 * Tech (Audio/Visual) is the Option B mockup (`av_quality`, `equipment`) and
 * is left as it is. The other eight teams each have Jack's approved pair:
 * an optional 1–5 rating that uses the team's display name, and optional
 * free-text details. Labels never use a "PCO team <id>" fallback.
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

/** Exact copy for the eight non-Tech teams. */
export const TEAM_DETAILS_QUESTION =
  "Anything you want the pastors to know? Wins, issues, people to follow up with. Totally up to you.";

/** Uses the team's display name, never a "PCO team <id>" fallback. */
export function teamOverallQuestion(displayName: string): string {
  return `How did ${displayName} go this Sunday overall?`;
}

function standardFields(displayName: string): readonly TeamQuestionField[] {
  return [
    {
      kind: "scale",
      key: "overall",
      label: teamOverallQuestion(displayName),
      optional: true,
      low: "1",
      high: "5",
    },
    {
      kind: "text",
      key: "details",
      label: TEAM_DETAILS_QUESTION,
      optional: true,
      placeholder: "",
    },
  ];
}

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
    fields: standardFields("Setup"),
  },
  welcoming: {
    kind: "welcoming",
    displayName: "Ushers",
    thanksName: "the ushers",
    heading: "For the ushers",
    fields: standardFields("Ushers"),
  },
  "kids-church": {
    kind: "kids-church",
    displayName: "Kids Ministry",
    thanksName: "the kids ministry team",
    heading: "For kids ministry",
    fields: standardFields("Kids Ministry"),
  },
  intercession: {
    kind: "intercession",
    displayName: "Intercession",
    thanksName: "the intercession team",
    heading: "For the intercession team",
    fields: standardFields("Intercession"),
  },
  hospitality: {
    kind: "hospitality",
    displayName: "Hospitality",
    thanksName: "the hospitality team",
    heading: "For the hospitality team",
    fields: standardFields("Hospitality"),
  },
  worship: {
    kind: "worship",
    displayName: "Worship",
    thanksName: "the worship team",
    heading: "For the worship team",
    fields: standardFields("Worship"),
  },
  "service-leaders": {
    kind: "service-leaders",
    displayName: "Service Leaders",
    thanksName: "the service leaders",
    heading: "For the service leaders",
    fields: standardFields("Service Leaders"),
  },
  host: {
    kind: "host",
    displayName: "Host",
    thanksName: "the hosts",
    heading: "For the hosts",
    fields: standardFields("Host"),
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
  "setup-and-set-down": ["overall", "details"],
  welcoming: ["overall", "details"],
  "kids-church": ["overall", "details"],
  intercession: ["overall", "details"],
  hospitality: ["overall", "details"],
  worship: ["overall", "details"],
  "service-leaders": ["overall", "details"],
  host: ["overall", "details"],
};
