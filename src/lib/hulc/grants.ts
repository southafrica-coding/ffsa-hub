// Who may grant (or revoke) which HULC role where. Pure. Grants and revokes
// are service-role writes (Data's contract, section 1), so this check runs
// first, on the caller's own live grants.
//
//   FFSA admin, national admin   any role, any valid scope
//   region captain               captain at a campus in their region, and
//                                core_team / host / follow_up_helper / member
//                                at any campus in their region
//   campus captain               core_team / host / follow_up_helper / member
//                                at their campus
//   anyone else                  nothing
//
// Scopes (Data): national_admin = national; captain = region | campus;
// everything else = campus.

import type { HulcRole, HulcRoleGrant, HulcScopeType } from "./contract";

export const HULC_HOST_ACCESS_DAYS = 7;

export function allowedScopes(role: HulcRole): readonly HulcScopeType[] {
  if (role === "national_admin") return ["national"];
  if (role === "captain") return ["region", "campus"];
  return ["campus"];
}

export type GrantTarget = {
  role: HulcRole;
  scopeType: HulcScopeType;
  /** Region of the target area (the region itself, or the campus's region). Null for national. */
  regionId: string | null;
  /** Null unless scopeType is campus. */
  campusId: string | null;
};

const CAPTAIN_GRANTS: readonly HulcRole[] = ["core_team", "host", "follow_up_helper", "member"];

export function canManageGrant(viewer: { isFfsaAdmin: boolean; grants: readonly HulcRoleGrant[] }, target: GrantTarget): boolean {
  if (!allowedScopes(target.role).includes(target.scopeType)) return false;
  if (viewer.isFfsaAdmin) return true;
  if (viewer.grants.some((g) => g.role === "national_admin")) return true;
  const captainOf = viewer.grants.filter((g) => g.role === "captain");
  const regionCaptain = target.regionId != null && captainOf.some((g) => g.scopeType === "region" && g.scopeId === target.regionId);
  if (target.scopeType !== "campus" || !target.campusId) return false;
  if (target.role === "captain") return regionCaptain;
  if (!CAPTAIN_GRANTS.includes(target.role)) return false;
  return regionCaptain || captainOf.some((g) => g.scopeType === "campus" && g.scopeId === target.campusId);
}

/** Host access ends 7 days after the night starts (Data: not automated, so Backend sets it at invite). */
export function hostExpiresAt(nightStartsAt: string): string | null {
  const start = Date.parse(nightStartsAt);
  if (!Number.isFinite(start)) return null;
  return new Date(start + HULC_HOST_ACCESS_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** Keep the later of two expiries (null = no expiry, the longest). */
export function laterExpiry(a: string | null, b: string | null): string | null {
  if (a == null || b == null) return null;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}
