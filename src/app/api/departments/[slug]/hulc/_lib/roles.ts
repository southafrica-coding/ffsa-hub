// Team: invite and grant HULC roles (phase 1, B1). Email invite only (Google
// sign-in stays off). Grants and revokes are service-role writes after the
// caller is checked (src/lib/hulc/grants.ts), as Data's contract asks.
// Hosts: access ends 7 days after their night starts (Data does not
// automate it), and they are added to that night's hosts.

import "server-only";

import { z } from "zod";
import { HULC_ROLES, HULC_SCOPE_TYPES, type HulcGrant, type HulcInviteResult, type HulcRole } from "@/lib/hulc/contract";
import { canManageGrant, hostExpiresAt, laterExpiry, type GrantTarget } from "@/lib/hulc/grants";
import { hulcError, hulcJson, mapHulcDbError } from "@/lib/hulc/http";
import { ensureInvitedUser } from "@/lib/hulc/invite";
import {
  addNightHost,
  extendGrant,
  findLiveGrant,
  getCampus,
  getGrant,
  getNightForHost,
  insertGrant,
  listGrantsForCampus,
  revokeGrant,
  type RoleGrantRow,
} from "@/lib/hulc/store";
import { bad, body, campusFor, covers, isUuid, openHulc, optionalText, uuid, type Ctx } from "./handlers";

const ROLE_LABEL: Record<HulcRole, string> = {
  national_admin: "a national admin",
  captain: "a captain",
  core_team: "core team",
  host: "a host",
  follow_up_helper: "a follow-up helper",
  member: "a member",
};

function toGrant(row: RoleGrantRow): HulcGrant {
  return {
    id: row.id,
    userId: row.user_id,
    role: row.role,
    scopeType: row.scope_type,
    regionId: row.region_id,
    campusId: row.campus_id,
    expiresAt: row.expires_at,
  };
}

export async function listGrantsRoute(request: Request, slug: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const campusId = new URL(request.url).searchParams.get("campusId");
  if (!campusId || !isUuid(campusId)) return bad({ campusId: "Please pick a campus." });
  const found = await campusFor(opened.ctx, campusId);
  if ("response" in found) return found.response;
  if (!covers(opened.ctx, found.campus, ["national_admin", "captain"])) return hulcError("forbidden");
  const rows = await listGrantsForCampus(opened.ctx.admin, found.campus);
  if (rows.error) return hulcError(mapHulcDbError(rows.error, "grants list"));
  return hulcJson({ grants: rows.data.map(toGrant) });
}

const grantSchema = z.object({
  email: z.string().trim().min(3).max(320),
  firstName: z.string().trim().min(1).max(80),
  lastName: optionalText(80),
  role: z.enum(HULC_ROLES),
  scopeType: z.enum(HULC_SCOPE_TYPES),
  regionId: z.preprocess((v) => (v === "" ? null : v), uuid.nullable().optional()),
  campusId: z.preprocess((v) => (v === "" ? null : v), uuid.nullable().optional()),
  nightId: z.preprocess((v) => (v === "" ? null : v), uuid.nullable().optional()),
  note: optionalText(500),
});

/** Resolve the target area to (region, campus) the checks and the row need. */
async function targetFor(ctx: Ctx, value: z.infer<typeof grantSchema>): Promise<{ response: Response } | { target: GrantTarget }> {
  if (value.scopeType === "national") return { target: { role: value.role, scopeType: "national", regionId: null, campusId: null } };
  if (value.scopeType === "region") {
    if (!value.regionId) return { response: bad({ regionId: "Please pick a region." }) };
    return { target: { role: value.role, scopeType: "region", regionId: value.regionId, campusId: null } };
  }
  if (!value.campusId) return { response: bad({ campusId: "Please pick a campus." }) };
  const campus = await getCampus(ctx.admin, value.campusId);
  if (campus.error) return { response: hulcError(mapHulcDbError(campus.error, "grant campus")) };
  if (!campus.data) return { response: hulcError("not_found") };
  return { target: { role: value.role, scopeType: "campus", regionId: campus.data.region_id, campusId: campus.data.id } };
}

export async function grantRoute(request: Request, slug: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const parsed = await body(request, grantSchema);
  if ("response" in parsed) return parsed.response;
  const value = parsed.value;

  const resolved = await targetFor(ctx, value);
  if ("response" in resolved) return resolved.response;
  const target = resolved.target;
  if (!canManageGrant(ctx.viewer, target)) return hulcError("forbidden");

  // Hosts are for one night: access ends 7 days after it starts.
  let expiresAt: string | null = null;
  if (value.role === "host") {
    if (!value.nightId) return bad({ nightId: "Pick the night they will host." });
    const night = await getNightForHost(ctx.admin, value.nightId);
    if (night.error) return hulcError(mapHulcDbError(night.error, "grant night"));
    if (!night.data || night.data.campus_id !== target.campusId) return bad({ nightId: "That night isn't on this campus." });
    if (night.data.status === "closed") return hulcError("night_closed");
    expiresAt = hostExpiresAt(night.data.starts_at);
    if (!expiresAt) return hulcError("server_error");
  } else if (value.nightId) {
    return bad({ nightId: "Only hosts are added to a night." });
  }

  const invited = await ensureInvitedUser(ctx.admin, {
    email: value.email,
    firstName: value.firstName,
    lastName: value.lastName ?? null,
    invitedBy: ctx.userId,
    roleLabel: ROLE_LABEL[value.role],
  });
  if (!invited.ok) {
    if (invited.reason === "invalid_email") return bad({ email: "Please check the email address." });
    if (invited.reason === "deactivated") return bad({ email: "That account is deactivated." });
    return hulcError("server_error");
  }

  const row = {
    user_id: invited.userId,
    role: value.role,
    scope_type: target.scopeType,
    region_id: target.scopeType === "region" ? target.regionId : null,
    campus_id: target.scopeType === "campus" ? target.campusId : null,
  };
  let grant: RoleGrantRow;
  const inserted = await insertGrant(ctx.admin, { ...row, expires_at: expiresAt, granted_by: ctx.userId, note: value.note ?? null });
  if (inserted.error) {
    if (inserted.error.code !== "23505") return hulcError(mapHulcDbError(inserted.error, "grant insert"));
    // One live row per (user, role, area). A host for another night: keep the later expiry.
    if (value.role !== "host") return hulcError("already_granted");
    const live = await findLiveGrant(ctx.admin, row);
    if (live.error || !live.data) return hulcError(live.error ? mapHulcDbError(live.error, "grant find") : "already_granted");
    const extended = await extendGrant(ctx.admin, live.data.id, laterExpiry(live.data.expires_at, expiresAt));
    if (extended.error) return hulcError(mapHulcDbError(extended.error, "grant extend"));
    grant = extended.data;
  } else {
    grant = inserted.data;
  }

  if (value.role === "host" && value.nightId) {
    const host = await addNightHost(ctx.admin, value.nightId, invited.userId, ctx.userId);
    if (host.error) return hulcError(mapHulcDbError(host.error, "night host"));
  }

  const invite: HulcInviteResult = { createdAccount: invited.created, emailSent: invited.emailSent, suppressed: invited.suppressed };
  return hulcJson({ grant: toGrant(grant), invite }, 201);
}

export async function revokeRoute(_request: Request, slug: string, roleId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  if (!isUuid(roleId)) return hulcError("not_found");
  const found = await getGrant(ctx.admin, roleId);
  if (found.error) return hulcError(mapHulcDbError(found.error, "grant read"));
  if (!found.data || found.data.revoked_at) return hulcError("not_found");
  let regionId = found.data.region_id;
  if (found.data.scope_type === "campus" && found.data.campus_id) {
    const campus = await getCampus(ctx.admin, found.data.campus_id);
    if (campus.error) return hulcError(mapHulcDbError(campus.error, "revoke campus"));
    regionId = campus.data?.region_id ?? null;
  }
  const target: GrantTarget = { role: found.data.role, scopeType: found.data.scope_type, regionId, campusId: found.data.campus_id };
  // Not visible to callers who could not grant it: same answer as missing.
  if (!canManageGrant(ctx.viewer, target)) return hulcError("not_found");
  const revoked = await revokeGrant(ctx.admin, roleId, ctx.userId);
  if (revoked.error) return hulcError(mapHulcDbError(revoked.error, "grant revoke"));
  return hulcJson({ grant: toGrant(revoked.data) });
}
