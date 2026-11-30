/**
 * Client-safe serve form config: types, defaults, and parsers.
 * No node:* or server-only imports — the public form and Form settings editor
 * both read from this module. Database I/O lives in serve-form-config-server.ts.
 *
 * Fallback default is serve-teams.ts. Team ids stay stable so served_before
 * keys keep working when a label is renamed.
 */

import { SERVE_TEAMS, SETUP_AND_SET_DOWN_ID, SETUP_AND_SET_DOWN_NOTE, type ServeTeamOption } from "@/lib/missio/serve-teams";

export const SERVE_FORM_TITLE_MAX = 120;
export const SERVE_FORM_INTRO_MAX = 2000;
export const SERVE_FORM_TEAM_LABEL_MAX = 80;
export const SERVE_FORM_TEAM_DESCRIPTION_MAX = 200;
export const SERVE_FORM_TEAMS_MAX = 24;
export const SERVE_TEAM_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const DEFAULT_SERVE_FORM_TITLE = "I’d like to serve";
export const DEFAULT_SERVE_FORM_INTRO =
  "Tell us about you, and your family if they want to serve too. We’ll check Planning Center when that is switched on, and a team leader will follow up.";

export type ServeFormQuestions = {
  family: boolean;
  houseChurch: boolean;
  availability: boolean;
  servedBefore: boolean;
};

export type ServeFormTeam = {
  id: string;
  label: string;
  description: string;
  sort: number;
  hidden: boolean;
};

export type ServeFormConfig = {
  title: string;
  intro: string;
  questions: ServeFormQuestions;
  teams: ServeFormTeam[];
};

export const DEFAULT_SERVE_FORM_QUESTIONS: ServeFormQuestions = {
  family: true,
  houseChurch: true,
  availability: true,
  servedBefore: true,
};

export function defaultServeFormTeams(): ServeFormTeam[] {
  return SERVE_TEAMS.map((team, index) => ({
    id: team.id,
    label: team.label,
    description: team.description?.trim() ?? "",
    sort: index,
    hidden: false,
  }));
}

export function defaultServeFormConfig(): ServeFormConfig {
  return {
    title: DEFAULT_SERVE_FORM_TITLE,
    intro: DEFAULT_SERVE_FORM_INTRO,
    questions: { ...DEFAULT_SERVE_FORM_QUESTIONS },
    teams: defaultServeFormTeams(),
  };
}

export function isServeTeamId(id: string): boolean {
  return SERVE_TEAM_ID_PATTERN.test(id) && id.length >= 2 && id.length <= 64;
}

/** New teams get a new slug. Existing ids are never reused. */
export function suggestTeamId(label: string, used: Iterable<string>): string {
  const taken = new Set(used);
  const base =
    label
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "team";
  const stem = isServeTeamId(base) ? base : `team-${base}`.replace(/[^a-z0-9-]/g, "").slice(0, 64) || "team";
  let id = isServeTeamId(stem) ? stem : "team";
  let n = 2;
  while (taken.has(id)) {
    const suffix = `-${n}`;
    id = `${stem.slice(0, 64 - suffix.length)}${suffix}`;
    n += 1;
  }
  return id;
}

/**
 * Public-facing team description. Setup always shows the Saturday time,
 * even when a stored Form settings row has an empty description.
 */
export function serveTeamPublicDescription(team: { id: string; description?: string | null }): string | undefined {
  if (team.id === SETUP_AND_SET_DOWN_ID) return SETUP_AND_SET_DOWN_NOTE;
  const stored = team.description?.trim() ?? "";
  return stored || undefined;
}

export function visibleServeTeams(config: ServeFormConfig): ServeTeamOption[] {
  return [...config.teams]
    .filter((team) => !team.hidden)
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
    .map((team) => {
      const description = serveTeamPublicDescription(team);
      return {
        id: team.id,
        label: team.label,
        ...(description ? { description } : {}),
      };
    });
}

export function knownServeTeamIds(config: ServeFormConfig): Set<string> {
  return new Set(config.teams.map((team) => team.id));
}

export function serveFormTeamLabel(config: ServeFormConfig, id: string): string {
  return config.teams.find((team) => team.id === id)?.label ?? id;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asTrimmedString(value: unknown, fallback: string, max: number): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, max);
}

/**
 * Coerce unknown JSON (or a partial editor payload) into a valid config.
 * Invalid teams are dropped. If none remain, the default team list is used.
 * Does not invent new ids for existing rows — a team without a valid id is ignored.
 */
export function parseServeFormConfig(raw: unknown): ServeFormConfig {
  const fallback = defaultServeFormConfig();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const input = raw as Record<string, unknown>;
  const questionsRaw = input.questions && typeof input.questions === "object" && !Array.isArray(input.questions)
    ? (input.questions as Record<string, unknown>)
    : {};
  const seen = new Set<string>();
  const teams: ServeFormTeam[] = [];
  const list = Array.isArray(input.teams) ? input.teams : [];
  list.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const row = item as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id.trim() : "";
    if (!isServeTeamId(id) || seen.has(id)) return;
    const label = asTrimmedString(row.label, "", SERVE_FORM_TEAM_LABEL_MAX);
    if (!label) return;
    seen.add(id);
    const sort = typeof row.sort === "number" && Number.isFinite(row.sort) ? row.sort : index;
    const description =
      typeof row.description === "string" ? row.description.trim().slice(0, SERVE_FORM_TEAM_DESCRIPTION_MAX) : "";
    teams.push({
      id,
      label,
      description,
      sort,
      hidden: asBoolean(row.hidden, false),
    });
  });
  teams.sort((a, b) => a.sort - b.sort);
  teams.forEach((team, index) => {
    team.sort = index;
  });
  return {
    title: asTrimmedString(input.title, fallback.title, SERVE_FORM_TITLE_MAX),
    intro: asTrimmedString(input.intro, fallback.intro, SERVE_FORM_INTRO_MAX),
    questions: {
      family: asBoolean(questionsRaw.family, fallback.questions.family),
      houseChurch: asBoolean(questionsRaw.houseChurch, fallback.questions.houseChurch),
      availability: asBoolean(questionsRaw.availability, fallback.questions.availability),
      servedBefore: asBoolean(questionsRaw.servedBefore, fallback.questions.servedBefore),
    },
    teams: teams.length > 0 ? teams.slice(0, SERVE_FORM_TEAMS_MAX) : fallback.teams,
  };
}

export type ServeFormConfigIssue = { path: string; message: string };

/** Strict check for a pastor save. Does not fill in defaults for missing teams. */
export function validateServeFormConfig(raw: unknown): { ok: true; config: ServeFormConfig } | { ok: false; issues: ServeFormConfigIssue[] } {
  const issues: ServeFormConfigIssue[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, issues: [{ path: "", message: "Check the fields and try again." }] };
  }
  const input = raw as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title.length < 1 || title.length > SERVE_FORM_TITLE_MAX) {
    issues.push({ path: "title", message: "Add a title for the form." });
  }
  const intro = typeof input.intro === "string" ? input.intro.trim() : "";
  if (intro.length < 1 || intro.length > SERVE_FORM_INTRO_MAX) {
    issues.push({ path: "intro", message: "Add a short intro." });
  }
  const questionsRaw =
    input.questions && typeof input.questions === "object" && !Array.isArray(input.questions)
      ? (input.questions as Record<string, unknown>)
      : null;
  if (
    !questionsRaw ||
    typeof questionsRaw.family !== "boolean" ||
    typeof questionsRaw.houseChurch !== "boolean" ||
    typeof questionsRaw.availability !== "boolean" ||
    typeof questionsRaw.servedBefore !== "boolean"
  ) {
    issues.push({ path: "questions", message: "Check the optional questions." });
  }
  if (!Array.isArray(input.teams) || input.teams.length < 1) {
    issues.push({ path: "teams", message: "Add at least one team." });
  } else if (input.teams.length > SERVE_FORM_TEAMS_MAX) {
    issues.push({ path: "teams", message: "That’s too many teams." });
  }
  const seen = new Set<string>();
  const teams: ServeFormTeam[] = [];
  (Array.isArray(input.teams) ? input.teams : []).forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      issues.push({ path: `teams.${index}`, message: "Check this team." });
      return;
    }
    const row = item as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id.trim() : "";
    if (!isServeTeamId(id)) {
      issues.push({ path: `teams.${index}.id`, message: "That team id isn’t valid." });
      return;
    }
    if (seen.has(id)) {
      issues.push({ path: `teams.${index}.id`, message: "Team ids must be unique." });
      return;
    }
    seen.add(id);
    const label = typeof row.label === "string" ? row.label.trim() : "";
    if (!label || label.length > SERVE_FORM_TEAM_LABEL_MAX) {
      issues.push({ path: `teams.${index}.label`, message: "Add a team name." });
      return;
    }
    const description =
      typeof row.description === "string" ? row.description.trim() : row.description == null ? "" : null;
    if (description === null || description.length > SERVE_FORM_TEAM_DESCRIPTION_MAX) {
      issues.push({ path: `teams.${index}.description`, message: "Keep the description short." });
      return;
    }
    if (typeof row.hidden !== "boolean") {
      issues.push({ path: `teams.${index}.hidden`, message: "Check whether this team is visible." });
      return;
    }
    teams.push({
      id,
      label,
      description,
      sort: index,
      hidden: row.hidden,
    });
  });
  if (issues.length) return { ok: false, issues };
  if (!teams.some((team) => !team.hidden)) {
    return { ok: false, issues: [{ path: "teams", message: "Keep at least one team visible on the form." }] };
  }
  return {
    ok: true,
    config: {
      title,
      intro,
      questions: {
        family: Boolean(questionsRaw?.family),
        houseChurch: Boolean(questionsRaw?.houseChurch),
        availability: Boolean(questionsRaw?.availability),
        servedBefore: Boolean(questionsRaw?.servedBefore),
      },
      teams,
    },
  };
}

/**
 * Team ids that a save must keep. Hide a team to take it off the public form;
 * omitting it would drop the id and break served_before keys and past sign-ups.
 * A first save must keep the serve-teams.ts defaults. Later saves must keep
 * every id already stored on the org's config row.
 */
export function requiredServeFormTeamIds(existing: ServeFormConfig | null | undefined, persisted = false): Set<string> {
  const source = persisted && existing ? existing : defaultServeFormConfig();
  return new Set(source.teams.map((team) => team.id));
}

export function missingRequiredTeamIds(teams: { id: string }[], required: Iterable<string>): string[] {
  const have = new Set(teams.map((team) => team.id));
  return [...required].filter((id) => !have.has(id));
}
