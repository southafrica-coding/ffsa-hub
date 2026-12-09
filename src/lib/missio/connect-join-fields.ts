/**
 * Labels and helpers for the Missio join-form columns added in 471.
 * Enum types come from Data's src/lib/missio/db-types.ts. Do not redeclare them here.
 */
import type {
  ConnectAgeRange,
  ConnectBaptismInterest,
  ConnectHeardAbout,
  ConnectLifeStage,
} from "@/lib/missio/db-types";

export type { ConnectAgeRange, ConnectBaptismInterest, ConnectHeardAbout, ConnectLifeStage };

/** First public-card consent version. Set on web Send; never trust a client-supplied value. */
export const MISSIO_CONNECT_CONSENT_VERSION = "missio-connect-2026-12";

export const AGE_RANGE_VALUES = [
  "under_18",
  "18_24",
  "25_34",
  "35_44",
  "45_54",
  "55_64",
  "65_plus",
] as const satisfies readonly ConnectAgeRange[];

export const LIFE_STAGE_VALUES = [
  "high_school",
  "university",
  "working",
  "retired",
  "other",
] as const satisfies readonly ConnectLifeStage[];

export const HEARD_ABOUT_VALUES = [
  "friend_family",
  "social",
  "google",
  "walked_past",
  "other",
] as const satisfies readonly ConnectHeardAbout[];

export const BAPTISM_INTEREST_VALUES = ["yes", "maybe", "no"] as const satisfies readonly ConnectBaptismInterest[];

export const AGE_RANGE_LABEL: Record<ConnectAgeRange, string> = {
  under_18: "Under 18",
  "18_24": "18–24",
  "25_34": "25–34",
  "35_44": "35–44",
  "45_54": "45–54",
  "55_64": "55–64",
  "65_plus": "65+",
};

export const LIFE_STAGE_LABEL: Record<ConnectLifeStage, string> = {
  high_school: "High School Student",
  university: "University Student",
  working: "Working Adult",
  retired: "Retired",
  other: "Other",
};

export const HEARD_ABOUT_LABEL: Record<ConnectHeardAbout, string> = {
  friend_family: "Friend or Family",
  social: "Social Media",
  google: "Google search",
  walked_past: "Walked past",
  other: "Other",
};

export const BAPTISM_INTEREST_LABEL: Record<ConnectBaptismInterest, string> = {
  yes: "Yes",
  maybe: "Maybe",
  no: "No",
};

const AGE_SET = new Set<string>(AGE_RANGE_VALUES);
const LIFE_SET = new Set<string>(LIFE_STAGE_VALUES);
const HEARD_SET = new Set<string>(HEARD_ABOUT_VALUES);
const INTEREST_SET = new Set<string>(BAPTISM_INTEREST_VALUES);

export function asAgeRange(value: unknown): ConnectAgeRange | null {
  return typeof value === "string" && AGE_SET.has(value) ? (value as ConnectAgeRange) : null;
}

export function asLifeStage(value: unknown): ConnectLifeStage | null {
  return typeof value === "string" && LIFE_SET.has(value) ? (value as ConnectLifeStage) : null;
}

export function asHeardAbout(value: unknown): ConnectHeardAbout | null {
  return typeof value === "string" && HEARD_SET.has(value) ? (value as ConnectHeardAbout) : null;
}

export function asBaptismInterest(value: unknown): ConnectBaptismInterest | null {
  return typeof value === "string" && INTEREST_SET.has(value) ? (value as ConnectBaptismInterest) : null;
}

export function formatLifeStage(stage: ConnectLifeStage | null, other: string | null | undefined): string | null {
  if (!stage) return null;
  if (stage === "other") return other?.trim() || LIFE_STAGE_LABEL.other;
  return LIFE_STAGE_LABEL[stage];
}

export function formatHeardAbout(heard: ConnectHeardAbout | null, other: string | null | undefined): string | null {
  if (!heard) return null;
  if (heard === "other") return other?.trim() || HEARD_ABOUT_LABEL.other;
  return HEARD_ABOUT_LABEL[heard];
}

export function formatBaptism(
  baptized: boolean | null,
  interest: ConnectBaptismInterest | null
): string | null {
  if (baptized === true) return "Baptised";
  if (baptized === false) {
    if (interest) return `Not baptised · Would like to be: ${BAPTISM_INTEREST_LABEL[interest]}`;
    return "Not baptised";
  }
  return null;
}

export type JoinFieldFact = { key: "area" | "knows" | "age" | "life" | "heard" | "baptism"; label: string; value: string };

export type JoinFieldSource = {
  area: string | null;
  knowsSomeone: boolean | null;
  knowsSomeoneNames: string | null;
  ageRange: ConnectAgeRange | null;
  lifeStage: ConnectLifeStage | null;
  lifeStageOther: string | null;
  heardAbout: ConnectHeardAbout | null;
  heardAboutOther: string | null;
  baptized: boolean | null;
  baptismInterest: ConnectBaptismInterest | null;
};

export const EMPTY_JOIN_FIELDS: JoinFieldSource = {
  area: null,
  knowsSomeone: null,
  knowsSomeoneNames: null,
  ageRange: null,
  lifeStage: null,
  lifeStageOther: null,
  heardAbout: null,
  heardAboutOther: null,
  baptized: null,
  baptismInterest: null,
};

/** Facts shown on the follow-up board card. The rest stay in the detail view. */
export const CARD_JOIN_FIELD_KEYS = ["area", "knows"] as const satisfies readonly JoinFieldFact["key"][];

/** Rows for the Follow-up card and detail. Empty or skipped answers are omitted. */
export function joinFieldFacts(
  source: JoinFieldSource,
  keys?: readonly JoinFieldFact["key"][]
): JoinFieldFact[] {
  const facts: JoinFieldFact[] = [];
  const area = source.area?.trim() || null;
  if (area) facts.push({ key: "area", label: "Area", value: area });

  if (source.knowsSomeone === true) {
    const names = source.knowsSomeoneNames?.trim();
    facts.push({ key: "knows", label: "Knows someone", value: names || "Yes" });
  } else if (source.knowsSomeone === false) {
    facts.push({ key: "knows", label: "Knows someone", value: "No" });
  }

  if (source.ageRange) facts.push({ key: "age", label: "Age", value: AGE_RANGE_LABEL[source.ageRange] });

  const life = formatLifeStage(source.lifeStage, source.lifeStageOther);
  if (life) facts.push({ key: "life", label: "Life stage", value: life });

  const heard = formatHeardAbout(source.heardAbout, source.heardAboutOther);
  if (heard) facts.push({ key: "heard", label: "How they heard", value: heard });

  const baptism = formatBaptism(source.baptized, source.baptismInterest);
  if (baptism) facts.push({ key: "baptism", label: "Baptism", value: baptism });

  return keys ? facts.filter((fact) => keys.includes(fact.key)) : facts;
}

/**
 * Pair-check rules from migration 471: dependents must be null unless the
 * parent answer allows them. The UI and the submit payload both use this.
 */
export function clearedJoinDependents<T extends JoinFieldSource>(fields: T): T {
  return {
    ...fields,
    knowsSomeoneNames: fields.knowsSomeone === true ? fields.knowsSomeoneNames : null,
    lifeStageOther: fields.lifeStage === "other" ? fields.lifeStageOther : null,
    heardAboutOther: fields.heardAbout === "other" ? fields.heardAboutOther : null,
    baptismInterest: fields.baptized === false ? fields.baptismInterest : null,
  };
}
