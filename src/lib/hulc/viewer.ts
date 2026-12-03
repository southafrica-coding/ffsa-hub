// Who the signed-in viewer is to HULC. Fail closed: any read error means
// "no HULC role" (never a 500 for the rest of the Hub), and the whole thing
// is off unless HULC_FOLLOW_UP_ENABLED is exactly "true".

import { hulcFollowUpEnabled } from "./flags";
import { callerHasRole, listOwnRoles, type Client, type RoleRow } from "./store";
import type { HulcRole, HulcRoleGrant, HulcViewer } from "./contract";

export function liveGrants(rows: readonly RoleRow[], now: number = Date.now()): HulcRoleGrant[] {
  return rows
    .filter((row) => !row.revoked_at)
    .filter((row) => !row.expires_at || Date.parse(row.expires_at) > now)
    .map((row) => ({
      role: row.role,
      scopeType: row.scope_type,
      scopeId: row.scope_type === "region" ? row.region_id : row.scope_type === "campus" ? row.campus_id : null,
      expiresAt: row.expires_at,
    }));
}

/** Does any grant with one of `roles` cover this campus (national, its region, or the campus itself)? */
export function grantsCoverCampus(
  grants: readonly HulcRoleGrant[],
  campus: { id: string; region_id: string },
  roles: readonly HulcRole[]
): boolean {
  return grants.some((grant) => {
    if (!roles.includes(grant.role)) return false;
    if (grant.scopeType === "national") return true;
    if (grant.scopeType === "region") return grant.scopeId === campus.region_id;
    return grant.scopeId === campus.id;
  });
}

async function isFfsaAdmin(user: Client): Promise<boolean> {
  try {
    const { data, error } = await user.rpc("is_admin");
    return !error && data === true;
  } catch {
    return false;
  }
}

async function readGrants(user: Client, userId: string): Promise<HulcRoleGrant[]> {
  try {
    const rows = await listOwnRoles(user, userId);
    return rows.error ? [] : liveGrants(rows.data);
  } catch {
    return [];
  }
}

const OFF: HulcViewer = { canUseHulcFollowUp: false, fieldOnly: false, isFfsaAdmin: false, grants: [] };

/**
 * canUseHulcFollowUp: flag on AND (FFSA admin / super_admin OR a live HULC
 * role). fieldOnly is left false here; the department hook
 * (departments/hulc-access.ts) sets it once it knows detail/budget access.
 */
export async function readHulcViewer(user: Client, userId: string): Promise<HulcViewer> {
  if (!hulcFollowUpEnabled() || !userId) return OFF;
  const [admin, grants] = await Promise.all([isFfsaAdmin(user), readGrants(user, userId)]);
  return { canUseHulcFollowUp: admin || grants.length > 0, fieldOnly: false, isFfsaAdmin: admin, grants };
}

/**
 * hulc_caller_has_role() for auth.uid(). Flag off, an error, a throw or a
 * missing function all answer false. Does not include FFSA admins.
 */
export async function callerHasLiveHulcRole(user: Client): Promise<boolean> {
  if (!hulcFollowUpEnabled()) return false;
  try {
    const result = await callerHasRole(user);
    return !result.error && result.data === true;
  } catch {
    return false;
  }
}
