/**
 * HULC role gating for the UI, on Backend's HulcViewer / HulcRoleGrant.
 *
 * Presentation only: it decides what to show. Real access is Backend's pre-checks and Data's
 * RLS / RPCs. Never rely on these helpers to keep data away from anyone; they only keep
 * buttons away from people who can't use them. Where the server already answers a question
 * (HulcInbox.viewer.canAssignOthers, HulcOwnerOption.atCap) the screens use its answer.
 */
import {
  HULC_ASSIGNER_ROLES,
  HULC_CORE_TEAM_CAP,
  HULC_INBOX_ROLES,
  HULC_NIGHT_CREATE_ROLES,
  type HulcOwnerOption,
  type HulcRole,
  type HulcRoleGrant,
  type HulcViewer,
} from "@/lib/hulc/contract";

// Field-only (no department tabs, lands on Follow-up) is Backend's isHulcFieldOnly
// (@/lib/departments/hulc-access), decided on the server from DepartmentAccess. It is not
// imported here so client bundles don't pull in the server-side role readers.

export type TabSet = "hulc" | "hulc_student" | "staff";
export type HulcTab = "school" | "finance" | "prayer" | "hulc" | "me";

type Now = string | Date | number;

function toMillis(value: Now): number {
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  return Date.parse(value);
}

/**
 * Grants still in force at `now`. readHulcViewer already drops expired rows; this re-checks on
 * the phone, where a page can stay open past a host's expiry. An unreadable expiry counts as
 * expired: show less, never more.
 */
export function liveGrants(viewer: Pick<HulcViewer, "grants">, now: Now = Date.now()): HulcRoleGrant[] {
  const at = toMillis(now);
  return viewer.grants.filter((grant) => {
    if (!grant.expiresAt) return true;
    const expires = Date.parse(grant.expiresAt);
    if (Number.isNaN(expires) || Number.isNaN(at)) return false;
    return expires > at;
  });
}

export function hasLiveRole(viewer: Pick<HulcViewer, "grants">, roles: readonly HulcRole[], now?: Now): boolean {
  return liveGrants(viewer, now).some((grant) => roles.includes(grant.role));
}

/** Captains AND core team (and national admins, FFSA admins) see the campus inbox. Hosts and helpers don't. */
export function canSeeInbox(viewer: HulcViewer, now?: Now): boolean {
  return viewer.isFfsaAdmin || hasLiveRole(viewer, HULC_INBOX_ROLES, now);
}

/**
 * Can give people to others somewhere. The inbox screen uses the server's per-campus answer
 * (HulcInbox.viewer.canAssignOthers); this is only for deciding what to show before it loads.
 */
export function canAssignOthers(viewer: HulcViewer, now?: Now): boolean {
  return viewer.isFfsaAdmin || hasLiveRole(viewer, HULC_ASSIGNER_ROLES, now);
}

/** Runs nights: hosts, captains, national admins, FFSA admins. Core team alone does not. */
export function canRunNights(viewer: HulcViewer, now?: Now): boolean {
  return viewer.isFfsaAdmin || hasLiveRole(viewer, HULC_NIGHT_CREATE_ROLES, now);
}

/** Captains and above see under-18s (Data: only they get full access to a minor). */
export function isCaptainOrAbove(viewer: HulcViewer, now?: Now): boolean {
  return viewer.isFfsaAdmin || hasLiveRole(viewer, ["captain", "national_admin"], now);
}

/**
 * "Asked to be contacted again" (HulcInbox.reconnectRequests): captains and national admins
 * (and FFSA admins). Core team never see the section, even if a list arrived.
 */
export function canSeeReconnectRequests(viewer: HulcViewer, now?: Now): boolean {
  return isCaptainOrAbove(viewer, now);
}

/** Field-only viewers get the HULC tabs; everyone else keeps the Hub's own shell. */
export function tabSet(viewer: Pick<HulcViewer, "fieldOnly">, isSchoolStudent = false): TabSet {
  if (!viewer.fieldOnly) return "staff";
  return isSchoolStudent ? "hulc_student" : "hulc";
}

/** The bottom tabs for the field-only chrome. Staff use the Hub's own navigation. */
export function tabsFor(set: TabSet): HulcTab[] {
  if (set === "hulc") return ["hulc", "me"];
  if (set === "hulc_student") return ["school", "finance", "prayer", "hulc", "me"];
  return [];
}

// ---------------------------------------------------------------------------
// Owners
// ---------------------------------------------------------------------------

/** HULC_CORE_TEAM_CAP for core team; null (no cap) for captains and helpers. */
export function ownerCapacity(role: HulcOwnerOption["role"] | "national_admin"): number | null {
  return role === "core_team" ? HULC_CORE_TEAM_CAP : null;
}

/**
 * Full = a core team owner the server says is at the cap. Captains are never Full, whatever
 * the row says (Jack: no cap on captains).
 */
export function isOwnerFull(option: Pick<HulcOwnerOption, "role" | "atCap">): boolean {
  return option.role === "core_team" && option.atCap === true;
}

/** Owners a person can go to: an under-18 only to a captain (Data: HU002 otherwise). */
export function eligibleOwners<T extends Pick<HulcOwnerOption, "role">>(options: readonly T[], isMinor: boolean): T[] {
  return isMinor ? options.filter((o) => o.role === "captain") : [...options];
}
