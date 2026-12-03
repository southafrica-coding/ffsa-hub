// Pure helpers for the campus inbox: display names, the reason line, and the
// suggested owner. Cap (Jack, 2 Dec; Data's hulc_owner_load): core team are
// capped at HULC_CORE_TEAM_CAP active people and are not suggested at the
// cap (the database refuses with owner_at_cap). Captains have no cap.

import type { HulcInboxPerson, HulcOwnerOption, HulcResponse } from "./contract";
import type { InboxPersonRow, TeamRow } from "./store";

export function displayName(first: string, last: string | null | undefined): string {
  const f = first.trim();
  const initial = (last ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${f} ${initial}.` : f;
}

const RESPONSE_LABEL: Record<HulcResponse, string> = {
  gave_life: "Gave their life",
  recommitted: "Recommitted",
  healed: "Healed",
  wants_to_join: "Wants to join",
  need_prayer: "Needs prayer",
  just_visiting: "Just visiting",
};

const SOURCE_LABEL = { connect_card: "scanned", host_added: "added by host", after_the_night: "added after" } as const;

/** Never includes prayer text. */
export function reasonLine(row: Pick<InboxPersonRow, "responses" | "captures" | "first_source">): string {
  const responses = [...new Set((row.responses ?? []).map((r) => r.response))].filter((r) => r in RESPONSE_LABEL);
  const parts: string[] = [];
  if (responses.length > 0) parts.push(responses.map((r) => RESPONSE_LABEL[r]).join(", "));
  const night = (row.captures ?? []).map((c) => c.night?.night_type?.name).find(Boolean);
  if (night) parts.push(night);
  parts.push(SOURCE_LABEL[row.first_source] ?? "added");
  return parts.join(" · ");
}

function ownerRole(roles: readonly string[]): HulcOwnerOption["role"] {
  if (roles.includes("captain")) return "captain";
  if (roles.includes("core_team")) return "core_team";
  return "follow_up_helper";
}

export function ownerOption(team: TeamRow): HulcOwnerOption {
  return {
    userId: team.user_id,
    name: team.display_name,
    role: ownerRole(team.roles ?? []),
    activeCount: Math.max(0, Math.floor(Number(team.active_count) || 0)),
    atCap: team.at_cap === true,
  };
}

/**
 * Core team not at the cap first (fewest active, then name). If none fits,
 * the captain with the fewest active. Null when the team is empty.
 * (Residence / year matching from the mockup needs owner residence and year;
 * hulc_owner_load does not return them in phase 1.)
 */
// Lead (2 Dec, provisional until POPIA sign-off): suggestions stay
// workload-only. TODO(hulc): prefer owners matching residence / year of study
// once Data's hulc_owner_load returns them (only if the schema already has them).
// FFSA admins are intentionally never offered as owners (Lead Q5, intended).
export function suggestOwner(team: readonly TeamRow[]): HulcOwnerOption | null {
  const options = team.map(ownerOption);
  const byLoad = (a: HulcOwnerOption, b: HulcOwnerOption) => a.activeCount - b.activeCount || a.name.localeCompare(b.name);
  const core = options.filter((o) => o.role === "core_team" && !o.atCap).sort(byLoad);
  if (core.length > 0) return core[0]!;
  return options.filter((o) => o.role === "captain").sort(byLoad)[0] ?? null;
}

export function toInboxPerson(row: InboxPersonRow, team: readonly TeamRow[], now: number = Date.now()): HulcInboxPerson {
  const created = Date.parse(row.created_at);
  return {
    id: row.id,
    campusId: row.campus_id ?? "",
    displayName: displayName(row.first_name, row.last_name),
    stage: row.stage,
    sideState: row.side_state,
    source: row.first_source,
    summary: row.is_minor ? reasonLine({ ...row, responses: [] }) : reasonLine(row),
    createdAt: row.created_at,
    waitingHours: Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / 3_600_000)) : 0,
    isMinor: row.is_minor,
    ownerUserId: row.owner_user_id,
    suggested: suggestOwner(team),
  };
}
