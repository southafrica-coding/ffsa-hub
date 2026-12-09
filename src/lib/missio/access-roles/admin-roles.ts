import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { callerIsAdmin } from "@/lib/auth/check-role-grant";
import { isFfsaStaffRole } from "@/components/missio/org-header";
import { MISSIO_SLUG } from "@/lib/missio/access";

/**
 * FFSA-admin routes for a person's Missio roles (`org_staff_roles`).
 *
 * Reads and writes go through the service-role client: an FFSA admin is not a
 * Missio member, so RLS would show them nothing, and the table has no write
 * policy. The Missio org is looked up here by slug; the client never sends it.
 * Every grant and removal writes one `audit_logs` row.
 */

/** Every role the table can hold (migrations 329 + 338). */
export const KNOWN_MISSIO_ROLES = [
  "pastor",
  "coach",
  "house_church_leader",
  "team_leader",
  "admin",
  "finance",
] as const;

/** Roles an FFSA admin may give or take here. Admin and finance stay hidden. */
export const EDITABLE_MISSIO_ROLES = ["pastor", "coach", "house_church_leader", "team_leader"] as const;

export type AdminRoleErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "self_edit"
  | "invalid_role"
  | "role_not_editable"
  | "user_not_found"
  | "already_granted"
  | "not_granted"
  | "server_error";

const STATUS: Record<AdminRoleErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  self_edit: 403,
  invalid_role: 400,
  role_not_editable: 400,
  user_not_found: 404,
  already_granted: 409,
  not_granted: 404,
  server_error: 500,
};

export const roleError = (code: AdminRoleErrorCode) => NextResponse.json({ error: code }, { status: STATUS[code] });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Canonical lower-case uuid, or null if the value is not a uuid. */
export function parseUserId(value: unknown): string | null {
  if (typeof value !== "string" || !UUID.test(value)) return null;
  return value.toLowerCase();
}

type Db = ReturnType<typeof createAdminClient>;

export type Ctx = { actorId: string; db: Db; orgId: string };

/** Signed in, an FFSA admin (super_admin or admin: the Permissions tab's gate), service client ready. */
export async function authorise(): Promise<Ctx | NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return roleError("unauthenticated");
  if (!(await callerIsAdmin(supabase, user.id))) return roleError("forbidden");

  let db: Db;
  try {
    db = createAdminClient();
  } catch (error) {
    console.error("[missio-roles] admin client unavailable", error instanceof Error ? error.message : "missing env");
    return roleError("server_error");
  }
  const org = await db.from("organisations").select("id").eq("slug", MISSIO_SLUG).maybeSingle();
  const orgId = (org.data as { id?: string } | null)?.id;
  if (org.error || !orgId) {
    console.error("[missio-roles] missio org lookup failed", org.error?.message ?? "not found");
    return roleError("server_error");
  }
  return { actorId: user.id.toLowerCase(), db, orgId };
}

export type RoleCheck = { ok: true; role: (typeof EDITABLE_MISSIO_ROLES)[number] } | { ok: false; res: NextResponse };

/** Unknown strings are `invalid_role`; admin and finance are `role_not_editable`. */
export function checkRole(value: unknown): RoleCheck {
  if (typeof value !== "string" || !(KNOWN_MISSIO_ROLES as readonly string[]).includes(value)) {
    return { ok: false, res: roleError("invalid_role") };
  }
  if (!(EDITABLE_MISSIO_ROLES as readonly string[]).includes(value)) {
    return { ok: false, res: roleError("role_not_editable") };
  }
  return { ok: true, role: value as (typeof EDITABLE_MISSIO_ROLES)[number] };
}

/** True when the target is a real user. `null` means the lookup failed. */
async function userExists(db: Db, userId: string): Promise<boolean | null> {
  const id = parseUserId(userId);
  if (!id) return false;
  const row = await db.from("users").select("id").eq("id", id).maybeSingle();
  if (row.error) {
    console.error("[missio-roles] user lookup failed", row.error.message);
    return null;
  }
  return Boolean(row.data);
}

/** `null` when the target can be edited; otherwise the response to send. */
export async function checkTarget(ctx: Ctx, userId: string, forEdit: boolean): Promise<NextResponse | null> {
  const id = parseUserId(userId);
  if (!id) return roleError("user_not_found");
  if (forEdit && id === ctx.actorId) return roleError("self_edit");
  const exists = await userExists(ctx.db, id);
  if (exists === null) return roleError("server_error");
  return exists ? null : roleError("user_not_found");
}

async function audit(ctx: Ctx, userId: string, role: string, action: "missio.role_granted" | "missio.role_removed") {
  const logged = await ctx.db.from("audit_logs").insert({
    user_id: ctx.actorId,
    action,
    resource_type: "org_staff_role",
    resource_id: userId,
    changes: { role, org: MISSIO_SLUG, orgId: ctx.orgId, targetUserId: userId },
    created_at: new Date().toISOString(),
  });
  if (logged.error) console.error("[missio-roles] audit failed", logged.error.message);
  return !logged.error;
}

type RoleRow = { role: string; created_at: string; granted_by: string | null; campus: string | null };

export async function listRoles(ctx: Ctx, userId: string): Promise<NextResponse> {
  const [roles, staff] = await Promise.all([
    ctx.db
      .from("org_staff_roles")
      .select("role, created_at")
      .eq("user_id", userId)
      .eq("org_id", ctx.orgId)
      .order("created_at", { ascending: true }),
    ctx.db.from("user_roles").select("roles!inner(name)").eq("user_id", userId),
  ]);
  if (roles.error || staff.error) {
    console.error("[missio-roles] read failed", roles.error?.message ?? staff.error?.message);
    return roleError("server_error");
  }
  const names = ((staff.data ?? []) as Array<{ roles: { name: string } | { name: string }[] | null }>).flatMap((row) =>
    Array.isArray(row.roles) ? row.roles.map((r) => r.name) : row.roles ? [row.roles.name] : []
  );
  return NextResponse.json({
    roles: ((roles.data ?? []) as Array<{ role: string; created_at: string }>).map((r) => ({
      role: r.role,
      grantedAt: r.created_at,
    })),
    hasFfsaStaffRole: names.some(isFfsaStaffRole),
  });
}

export async function grantRole(ctx: Ctx, userId: string, role: string): Promise<NextResponse> {
  const held = await ctx.db
    .from("org_staff_roles")
    .select("id")
    .eq("user_id", userId)
    .eq("org_id", ctx.orgId)
    .eq("role", role)
    .maybeSingle();
  if (held.error) {
    console.error("[missio-roles] read failed", held.error.message);
    return roleError("server_error");
  }
  if (held.data) return roleError("already_granted");

  const inserted = await ctx.db
    .from("org_staff_roles")
    .insert({ user_id: userId, org_id: ctx.orgId, role, granted_by: ctx.actorId })
    .select("id, created_at")
    .single();
  if (inserted.error || !inserted.data) {
    // A parallel grant that won the race trips the (user, org, role) unique key.
    if (inserted.error?.code === "23505") return roleError("already_granted");
    console.error("[missio-roles] grant failed", inserted.error?.message);
    return roleError("server_error");
  }
  const row = inserted.data as { id: string; created_at: string };

  if (!(await audit(ctx, userId, role, "missio.role_granted"))) {
    // No audit row, no grant: undo it rather than leave an unlogged change.
    const undo = await ctx.db.from("org_staff_roles").delete().eq("id", row.id);
    if (undo.error) console.error("[missio-roles] rollback of unlogged grant failed", undo.error.message);
    return roleError("server_error");
  }
  return NextResponse.json({ role, grantedAt: row.created_at }, { status: 201 });
}

export async function removeRole(ctx: Ctx, userId: string, role: string): Promise<NextResponse> {
  const held = await ctx.db
    .from("org_staff_roles")
    .select("id, role, created_at, granted_by, campus")
    .eq("user_id", userId)
    .eq("org_id", ctx.orgId)
    .eq("role", role)
    .maybeSingle();
  if (held.error) {
    console.error("[missio-roles] read failed", held.error.message);
    return roleError("server_error");
  }
  const row = held.data as (RoleRow & { id: string }) | null;
  if (!row) return roleError("not_granted");

  const removed = await ctx.db.from("org_staff_roles").delete().eq("id", row.id).select("id");
  if (removed.error) {
    console.error("[missio-roles] remove failed", removed.error.message);
    return roleError("server_error");
  }
  const deleted = removed.data ?? [];
  if (deleted.length === 0) return roleError("not_granted");
  if (!(await audit(ctx, userId, role, "missio.role_removed"))) {
    // Put the row back as it was rather than leave an unlogged removal.
    const undo = await ctx.db.from("org_staff_roles").insert({
      id: row.id,
      user_id: userId,
      org_id: ctx.orgId,
      role,
      granted_by: row.granted_by,
      campus: row.campus,
      created_at: row.created_at,
    });
    if (undo.error) console.error("[missio-roles] rollback of unlogged removal failed", undo.error.message);
    return roleError("server_error");
  }
  return new NextResponse(null, { status: 204 });
}
