import type { ServeFormConfig } from "@/lib/missio/serve-form-config";
import { visibleServeTeams } from "@/lib/missio/serve-form-config";

export type WhatsAppTeamPick = { id: string | null; name: string };

export type MappedServeTeams = {
  teamIds: string[];
  teamOther: string | null;
};

function key(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Bot fallback labels and everyday typo/aliases → Form settings slugs.
 * An empty string means “no form team”: keep the typed name in team_other.
 * “Worship / band” is intentionally unmapped — it is not on the serve form.
 */
export const WHATSAPP_TEAM_ALIASES: Readonly<Record<string, string>> = {
  "worship / band": "",
  worship: "",
  "production / tech": "tech-team",
  production: "tech-team",
  tech: "tech-team",
  "tech team": "tech-team",
  welcome: "welcoming",
  welcoming: "welcoming",
  kids: "kids-church",
  "kids church": "kids-church",
  prayer: "intercession",
  intercession: "intercession",
  "intercession (prayer)": "intercession",
  hospitality: "hospitality",
  "setup and set down": "setup-and-set-down",
  setup: "setup-and-set-down",
};

function isFormTeamId(id: string | null | undefined, knownIds: Set<string>): id is string {
  if (!id || id.startsWith("fallback-")) return false;
  return knownIds.has(id);
}

/** Map bot or typed team picks onto the live Form settings list. */
export function mapWhatsAppServeTeams(
  teams: readonly WhatsAppTeamPick[],
  config: ServeFormConfig
): MappedServeTeams {
  const visible = visibleServeTeams(config);
  const knownIds = new Set(config.teams.map((team) => team.id));
  const byLabel = new Map(config.teams.map((team) => [key(team.label), team.id]));
  for (const team of visible) byLabel.set(key(team.label), team.id);

  const teamIds: string[] = [];
  const other: string[] = [];

  const pushId = (id: string) => {
    if (!teamIds.includes(id)) teamIds.push(id);
  };
  const pushOther = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!other.some((item) => key(item) === key(trimmed))) other.push(trimmed);
  };

  for (const team of teams) {
    const named = (team.name ?? "").trim();
    if (isFormTeamId(team.id, knownIds)) {
      pushId(team.id);
      continue;
    }
    const alias = WHATSAPP_TEAM_ALIASES[key(named)];
    if (alias === "") {
      pushOther(named);
      continue;
    }
    const mapped = (named ? byLabel.get(key(named)) : null) ?? (alias && knownIds.has(alias) ? alias : null);
    if (mapped) pushId(mapped);
    else if (named) pushOther(named);
  }

  return { teamIds, teamOther: other.length > 0 ? other.join("; ") : null };
}
