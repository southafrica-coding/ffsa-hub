import type { PcoMatchStatus } from "./match-pco";

/**
 * Leader-facing Planning Center badge. Never invents a match: green only when
 * we already stored a PCO person id or a confirmed `matched` status.
 *
 * `not_found` means the lookup ran and found no unique person — they need an
 * invite. `skipped` (flag off, or the People API failed, including a 403) and
 * `ambiguous` (more than one hit) are “not checked yet”.
 */
export type PcoBadgeState = "in_pco" | "needs_invite" | "not_checked";

export type PcoBadgePerson = {
  pcoStatus: PcoMatchStatus;
  pcoPersonId: string | null;
};

export const PCO_BADGE_LABEL: Record<PcoBadgeState, string> = {
  in_pco: "In Planning Center",
  needs_invite: "Needs invite",
  not_checked: "Not checked yet",
};

export function pcoBadgeState(person: PcoBadgePerson): PcoBadgeState {
  if (person.pcoPersonId || person.pcoStatus === "matched") return "in_pco";
  if (person.pcoStatus === "not_found") return "needs_invite";
  return "not_checked";
}

export const PCO_BADGE_SETTINGS_NOTE =
  "Each person on a sign-up shows a Planning Center badge: a green check when they’re already in Planning Center, amber when they need an invite, and grey when we haven’t been able to check yet.";

export const PCO_INVITE_NOT_READY =
  "No invite link yet. Add the Church Center signup URL, or wait until Planning Center People access is on.";
