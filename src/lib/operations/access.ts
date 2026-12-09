// Who is on the operations team.
//
// Operations is a DEPARTMENT (Jack's Departments & Services model): the
// staff ministry with slug `operations`. Its active members and leaders
// are the team. Admins pass, and the operations.team key covers a helper
// from outside the department. Mirrors public.is_ops_team() (migration 438).
//
// Operations keys only count when given for EVERYTHING (no scope on the
// grant, or on the role that bundles it), like public.has_unscoped_permission.
// hasModuleAccess("operations") is deliberately not used: it passes on any
// operations.* key at any scope, so an area lead, or a lead scoped to one
// program, would pass as the whole team.
//
// Works with the user's client or the service role, because it checks a
// given user id rather than auth.uid() (Slack button presses use the
// service role).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const OPERATIONS_DEPARTMENT_SLUG = "operations";

/** Active member or leader of the Operations department. */
export async function isOperationsMember(client: Client, userId: string): Promise<boolean> {
  const { data, error } = await client
    .from("staff_ministry_members")
    .select("id, staff_ministries!inner(slug, is_active)")
    .eq("user_id", userId)
    .eq("status", "active")
    .eq("staff_ministries.slug", OPERATIONS_DEPARTMENT_SLUG)
    .eq("staff_ministries.is_active", true)
    .limit(1);
  if (error) return false;
  return ((data as unknown[] | null)?.length ?? 0) > 0;
}

const ADMIN_ROLES = ["super_admin", "admin"];
const nameOf = (r: { name?: string } | { name?: string }[] | null | undefined) =>
  (Array.isArray(r) ? r : [r]).map((x) => x?.name).filter(Boolean) as string[];

/** Mirrors public.has_unscoped_permission(key) for a given user (active check left to the caller). */
export async function hasUnscopedPermission(client: Client, userId: string, key: string): Promise<boolean> {
  const [direct, roles] = await Promise.all([
    client
      .from("user_permissions")
      .select("id, permissions!inner(key)")
      .eq("user_id", userId)
      .is("scope_type", null)
      .eq("permissions.key", key)
      .limit(1),
    client.from("user_roles").select("role_id").eq("user_id", userId).is("scope_type", null),
  ]);
  if (direct.error || roles.error) return false;
  if ((direct.data?.length ?? 0) > 0) return true;
  const roleIds = [...new Set(((roles.data ?? []) as { role_id: string }[]).map((r) => r.role_id))];
  if (roleIds.length === 0) return false;
  const { data, error } = await client
    .from("role_permissions")
    .select("role_id, permissions!inner(key)")
    .in("role_id", roleIds)
    .eq("permissions.key", key)
    .limit(1);
  return !error && (data?.length ?? 0) > 0;
}

/** Has the admin or super_admin role (at any scope, like is_admin()). */
export async function hasAdminRole(client: Client, userId: string): Promise<boolean> {
  const { data, error } = await client.from("user_roles").select("roles(name)").eq("user_id", userId);
  if (error) return false;
  return ((data ?? []) as { roles: { name?: string } | { name?: string }[] | null }[]).some((r) =>
    nameOf(r.roles).some((n) => ADMIN_ROLES.includes(n))
  );
}

/**
 * The Maintenance lead runs maintenance requests: Slack settings for
 * maintenance, the request button and the follow-up. Admin, or an unscoped
 * operations.maintenance.lead. Mirrors public.is_ops_area_lead('maintenance')
 * (migrations 441, 443). Inactive accounts never pass.
 */
export async function isMaintenanceLead(client: Client, userId: string): Promise<boolean> {
  const { data: user } = await client.from("users").select("is_active").eq("id", userId).maybeSingle();
  if (!user || user.is_active === false) return false;
  if (await hasAdminRole(client, userId)) return true;
  return hasUnscopedPermission(client, userId, "operations.maintenance.lead");
}

/** Admin, unscoped operations.team holder, or Operations department member. Inactive accounts never pass. */
export async function isOpsTeam(client: Client, userId: string): Promise<boolean> {
  const [{ data: user }, { data: roles, error: rolesError }] = await Promise.all([
    client.from("users").select("is_active").eq("id", userId).maybeSingle(),
    client.from("user_roles").select("roles(name)").eq("user_id", userId),
  ]);
  if (!user || user.is_active === false) return false;
  // is_admin() counts the admin roles at any scope; so does this.
  if (!rolesError && ((roles ?? []) as { roles: { name?: string } | { name?: string }[] | null }[]).some((r) => nameOf(r.roles).some((n) => ADMIN_ROLES.includes(n)))) {
    return true;
  }
  if (await hasUnscopedPermission(client, userId, "operations.team")) return true;
  return isOperationsMember(client, userId);
}

/**
 * Sees who lives in each base room and messages a room (migration 465):
 * the operations team, or an unscoped operations.hospitality holder.
 * Mirrors public.is_ops_hospitality().
 */
export async function isOpsHospitality(client: Client, userId: string): Promise<boolean> {
  if (await isOpsTeam(client, userId)) return true;
  const { data: user } = await client.from("users").select("is_active").eq("id", userId).maybeSingle();
  if (!user || user.is_active === false) return false;
  return hasUnscopedPermission(client, userId, "operations.hospitality");
}
