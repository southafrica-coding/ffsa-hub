/**
 * Public serve-form team/area options.
 *
 * Positions for the public serve form. Marlon’s “Volunteer sign up 15 November”
 * (https://forms.gle/zZecRWYX7K24YcjQ9) supplied the first five, in this order,
 * labels as written. Jack added a sixth: Tech team.
 * The public form, submit API, and leader view all read from this module.
 * Keep ids stable — submissions store them.
 */

export type ServeTeamSubRole = {
  id: string;
  label: string;
  description?: string;
};

export type ServeTeamOption = {
  id: string;
  label: string;
  description?: string;
  subRoles?: readonly ServeTeamSubRole[];
};

/** Shown wherever someone chooses Setup — public form, Form settings, and any other serve on-ramp. */
export const SETUP_AND_SET_DOWN_ID = "setup-and-set-down";
export const SETUP_AND_SET_DOWN_NOTE = "Setup serves on Saturdays, 2:00–3:30pm";

/** Display label for the stored `welcoming` id (Jack, Nov 2026). The id stays `welcoming` so existing submissions stay compatible. */
export const SERVE_TEAMS: readonly ServeTeamOption[] = [
  { id: "intercession", label: "Intercession (Prayer)" },
  { id: "kids-church", label: "Kids Church" },
  { id: "welcoming", label: "Ushers" },
  { id: "hospitality", label: "Hospitality" },
  { id: "setup-and-set-down", label: "Setup and set down", description: SETUP_AND_SET_DOWN_NOTE },
  { id: "tech-team", label: "Tech team" },
] as const;

export function serveTeamById(id: string): ServeTeamOption | null {
  return SERVE_TEAMS.find((team) => team.id === id) ?? null;
}

export function isKnownServeTeamId(id: string): boolean {
  return SERVE_TEAMS.some((team) => team.id === id);
}

export function serveTeamLabel(id: string): string {
  return serveTeamById(id)?.label ?? id;
}
