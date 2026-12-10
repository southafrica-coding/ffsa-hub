// OPS Building Access: who may open the service, and which viewer they are.
//
// Three permissions (migration 486):
//   operations.access.admin      — the five access admins
//   operations.access.face_enrol — H E and Gideon mark face enrolment done
//   operations.access.walkthrough_signoff — H E, Gideon and Jack sign off lockup walkthroughs (r6)
// Plus is_admin() (an access admin, NOT a face enroller), and ministry leaders (staff_ministry_members.member_role =
// 'leader') who sponsor their own people. A list member's own row also
// opens the pages, so they can finish onboarding and use the alarm.

import { hasAdminRole, hasUnscopedPermission } from "@/lib/operations/access";
import type { Viewer } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const ACCESS_ADMIN_KEY = "operations.access.admin";
export const ACCESS_FACE_KEY = "operations.access.face_enrol";
export const ACCESS_WALKTHROUGH_KEY = "operations.access.walkthrough_signoff";

export type Person = { id: string; first_name: string | null; last_name: string | null; preferred_name: string | null };

export function displayName(p: Pick<Person, "first_name" | "last_name" | "preferred_name"> | null | undefined, fallback = "Someone"): string {
  if (!p) return fallback;
  const preferred = (p.preferred_name ?? "").trim();
  if (preferred) return preferred;
  const full = [p.first_name, p.last_name].filter(Boolean).join(" ").trim();
  return full || fallback;
}

/**
 * Active super admin with alarm permission through the role alone (no list
 * row). The role must be GLOBAL (scope_type null), like public.has_any_role /
 * is_admin(); a plain admin, an operations.access.admin holder and a scoped
 * super_admin row never count. The account must be active (loadViewer already
 * refuses is_active = false; the database re-checks it). The answer comes from
 * the database's own ops_access_alarm_allowed (migration 515), which is the
 * same check every press goes through, so the screens and the server cannot
 * disagree. Any error, or 515 not applied yet, is "no" (fail closed).
 */
export async function superAdminAlarmAllowed(client: Client, userId: string): Promise<boolean> {
  try {
    const { data, error } = await client.from("user_roles").select("scope_type, roles(name)").eq("user_id", userId);
    if (error) return false;
    const isSuper = ((data ?? []) as { scope_type: string | null; roles: { name?: string } | { name?: string }[] | null }[]).some(
      (r) => r.scope_type == null && (Array.isArray(r.roles) ? r.roles : [r.roles]).some((x) => x?.name === "super_admin")
    );
    if (!isSuper) return false;
    const { data: allowed, error: rpcError } = await client.rpc("ops_access_alarm_allowed", { p_user: userId });
    return !rpcError && allowed === true;
  } catch {
    return false;
  }
}

export async function loadViewer(client: Client, userId: string): Promise<Viewer | null> {
  const [person, isAdmin, isAccessAdmin, canEnrolFace, canSignOffWalkthrough, leadRows] = await Promise.all([
    client.from("users").select("id, first_name, last_name, preferred_name, is_active").eq("id", userId).maybeSingle(),
    hasAdminRole(client, userId),
    hasUnscopedPermission(client, userId, ACCESS_ADMIN_KEY),
    hasUnscopedPermission(client, userId, ACCESS_FACE_KEY),
    hasUnscopedPermission(client, userId, ACCESS_WALKTHROUGH_KEY),
    client
      .from("staff_ministry_members")
      .select("staff_ministry_id, staff_ministries!inner(is_active)")
      .eq("user_id", userId)
      .eq("status", "active")
      .eq("member_role", "leader")
      .eq("staff_ministries.is_active", true),
  ]);
  if (person.error || !person.data || person.data.is_active === false) return null;
  const alarmBySuperAdmin = await superAdminAlarmAllowed(client, userId);
  const leadsMinistryIds = ((leadRows.data ?? []) as { staff_ministry_id: string }[]).map((r) => r.staff_ministry_id);
  return {
    userId,
    name: displayName(person.data),
    isAdmin: isAdmin || isAccessAdmin,
    // S2: the face-enroller permission only. Admins are not enrollers by default.
    canEnrolFace,
    // r6: the walkthrough sign-off permission only. Being an admin is not enough.
    canSignOffWalkthrough,
    alarmBySuperAdmin,
    leadsMinistryIds,
    isMinistryLeader: leadsMinistryIds.length > 0,
  };
}

/**
 * May this person open the Building Access pages at all? Admins, the face
 * enroller, ministry leaders, and anyone with a list row (pending, approved
 * or active) can. Everyone else gets a 404.
 */
export async function canOpenAccess(client: Client, viewer: Viewer): Promise<boolean> {
  if (viewer.isAdmin || viewer.canEnrolFace || viewer.canSignOffWalkthrough || viewer.isMinistryLeader) return true;
  // 486 tables may not exist yet: treat a missing-relation error as "no".
  const { data, error } = await client
    .from("ops_access_members")
    .select("id")
    .eq("user_id", viewer.userId)
    .in("status", ["pending", "approved", "active"])
    .limit(1);
  if (error) return false;
  return (data?.length ?? 0) > 0;
}

export const ACCESS_TABLES = [
  "ops_access_groups",
  "ops_access_members",
  "ops_access_acks",
  "ops_access_alarm_log",
  "ops_access_alarm_state",
  "ops_access_lockup_checklists",
  "ops_access_failed_lockups",
] as const;

/**
 * True only when the error says one of 486's OWN tables is missing (so 486
 * isn't applied). Any other error — a missing column, another table, RLS —
 * is a real error, not "not set up".
 */
export function isMissingRelation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const m = (err.message ?? "").toLowerCase();
  const namesOurs = ACCESS_TABLES.some((t) => new RegExp(`\\b(public\\.)?${t}\\b`).test(m));
  if (!namesOurs) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  return /relation "?(public\.)?ops_access_\w+"? does not exist/.test(m) || m.includes("could not find the table");
}
