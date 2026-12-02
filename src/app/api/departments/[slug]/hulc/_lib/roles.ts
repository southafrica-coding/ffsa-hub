// Team: invite and grant HULC roles (phase 1, B1). Email invite only (Google
// sign-in stays off). Grants and revokes are service-role writes after the
// caller is checked (src/lib/hulc/grants.ts), as Data's contract asks.
// Hosts: access ends 7 days after their night starts (Data does not
// automate it), and they are added to that night's hosts.

import "server-only";

import { z } from "zod";
import { HULC_ROLES, HULC_SCOPE_TYPES, type HulcGrant, type HulcInviteResult, type HulcRole } from "@/lib/hulc/contract";
import { HULC_HOST_NIGHT_MAX_DAYS_AHEAD, canManageGrant, hostExpiresAt, hostNightProblem, laterExpiry, type GrantTarget } from "@/lib/hulc/grants";
import { hulcError, hulcJson, mapHulcDbError } from "@/lib/hulc/http";
import { lookupInvitee, prepareInvitee, rollbackInvitee, sendInviteEmail } from "@/lib/hulc/invite";
import { requiredText, stripZeroWidth } from "@/lib/hulc/text";
import { getRateLimiter, retryAfterSeconds } from "@/lib/rate-limit";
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
  userCards,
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

/** The target area of an existing grant, as the manage check wants it. */
function targetOf(row: RoleGrantRow, campus: { id: string; region_id: string } | null): GrantTarget {
  return {
    role: row.role,
    scopeType: row.scope_type,
    regionId: row.scope_type === "region" ? row.region_id : row.scope_type === "campus" ? (campus?.region_id ?? null) : null,
    campusId: row.scope_type === "campus" ? row.campus_id : null,
  };
}

/**
 * Name and email only for a grant the caller may manage (grant / revoke it);
 * for any other grant the caller can see, grantee is null.
 */
async function withGrantees(ctx: Ctx, rows: readonly RoleGrantRow[], campus: { id: string; region_id: string } | null): Promise<HulcGrant[]> {
  const manageable = rows.filter((row) => canManageGrant(ctx.viewer, targetOf(row, campus)));
  const cards = manageable.length > 0 ? await userCards(ctx.admin, manageable.map((row) => row.user_id)) : null;
  // A names failure is not fatal for the list: the screen shows the role without a name.
  const known = new Set(manageable.map((row) => row.id));
  return rows.map((row) => {
    const card = known.has(row.id) && cards && !cards.error ? cards.data.get(row.user_id) : undefined;
    return toGrant(row, card ? { displayName: card.name, email: card.email } : null);
  });
}

function toGrant(row: RoleGrantRow, grantee: HulcGrant["grantee"] = null): HulcGrant {
  return {
    id: row.id,
    userId: row.user_id,
    role: row.role,
    scopeType: row.scope_type,
    regionId: row.region_id,
    campusId: row.campus_id,
    expiresAt: row.expires_at,
    grantee,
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
  return hulcJson({ grants: await withGrantees(opened.ctx, rows.data, found.campus) });
}

const grantSchema = z.object({
  email: z.string().trim().min(3).max(320),
  firstName: requiredText(80),
  lastName: z.preprocess(
    // empty / plain whitespace = no last name; zero-width-only is NOT empty text, it is refused (#845 N-d)
    (v) => (typeof v === "string" ? (/^[ \t\r\n]*$/.test(v) ? null : stripZeroWidth(v)) : v),
    z.string().trim().min(1).max(80).nullable().optional()
  ),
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

export const HULC_INVITE_LIMIT = 30;
export const HULC_INVITE_WINDOW_SECONDS = 60 * 60;

/** Per caller: invites send email and probe accounts, so they are not unlimited. */
async function inviteLimit(userId: string): Promise<Response | null> {
  try {
    const hit = await getRateLimiter().hit(`hulc:invite:${userId}`, { limit: HULC_INVITE_LIMIT, windowSeconds: HULC_INVITE_WINDOW_SECONDS });
    if (hit.allowed) return null;
    return hulcError("rate_limited", undefined, { "Retry-After": String(retryAfterSeconds(hit)) });
  } catch {
    console.error("[hulc] invite limiter unavailable");
    return hulcError("server_error");
  }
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

  // Hosts are for one night: access ends 7 days after it starts. A night more
  // than 60 days ahead, or already over, can't take a host (expiry is bounded).
  let expiresAt: string | null = null;
  if (value.role === "host") {
    if (!value.nightId) return bad({ nightId: "Pick the night they will host." });
    const night = await getNightForHost(ctx.admin, value.nightId);
    if (night.error) return hulcError(mapHulcDbError(night.error, "grant night"));
    if (!night.data || night.data.campus_id !== target.campusId) return bad({ nightId: "That night isn't on this campus." });
    if (night.data.status === "closed") return hulcError("night_closed");
    const problem = hostNightProblem(night.data.starts_at);
    if (problem === "too_far") return bad({ nightId: `Hosts can only be added up to ${HULC_HOST_NIGHT_MAX_DAYS_AHEAD} days before the night.` });
    if (problem === "ended") return bad({ nightId: "That night is already over." });
    expiresAt = hostExpiresAt(night.data.starts_at);
    if (!expiresAt) return hulcError("server_error");
  } else if (value.nightId) {
    return bad({ nightId: "Only hosts are added to a night." });
  }

  // From here: every check first, nothing created until they all pass.
  const limited = await inviteLimit(ctx.userId);
  if (limited) return limited;

  const lookup = await lookupInvitee(ctx.admin, value.email);
  if (!lookup.ok) {
    if (lookup.reason === "invalid_email") return bad({ email: "Please check the email address." });
    // One neutral message for a deactivated account: no account enumeration.
    if (lookup.reason === "deactivated") return bad({ email: "We couldn't add that address. Please ask a Hub admin." });
    return hulcError("server_error");
  }
  // MF1: no role, of any kind, to your own account.
  if (lookup.existing && lookup.existing.id === ctx.userId) return hulcError("cannot_grant_self");

  const areaRow = {
    role: value.role,
    scope_type: target.scopeType,
    region_id: target.scopeType === "region" ? target.regionId : null,
    campus_id: target.scopeType === "campus" ? target.campusId : null,
  };
  // Idempotent re-invite (Lead 2 Dec, provisional): an existing account that already holds this
  // live role is not an error. Nothing is created; the setup email is resent if they never finished
  // setup; the answer is 200 with the grant they hold (201 is only for a NEW grant).
  let grant: RoleGrantRow | null = null;
  let created = false;
  if (lookup.existing && value.role !== "host") {
    const live = await findLiveGrant(ctx.admin, { ...areaRow, user_id: lookup.existing.id });
    if (live.error) return hulcError(mapHulcDbError(live.error, "grant pre-check"));
    grant = live.data;
  }

  // Create or reuse the account, then the grant, then (last) the email.
  const prepared = await prepareInvitee(ctx.admin, { email: lookup.email, firstName: value.firstName, lastName: value.lastName ?? null, existing: lookup.existing });
  if (!prepared.ok) return hulcError(prepared.reason === "needs_admin_link" ? "existing_login_needs_admin_link" : "server_error");
  const invitee = prepared.invitee;
  const undo = async (response: Response) => {
    await rollbackInvitee(ctx.admin, invitee);
    return response;
  };

  const row = { ...areaRow, user_id: invitee.userId };
  if (!grant) {
    const inserted = await insertGrant(ctx.admin, { ...row, expires_at: expiresAt, granted_by: ctx.userId, note: value.note ?? null });
    if (!inserted.error) {
      grant = inserted.data;
      created = true;
    } else if (inserted.error.code !== "23505") {
      return undo(hulcError(mapHulcDbError(inserted.error, "grant insert")));
    } else {
      // One live row per (user, role, area): someone (an earlier invite, or a concurrent one) holds it.
      // NEVER roll back after a 23505 (review N1): the account is in use. Re-read, and for a host
      // for another night keep the later expiry.
      const live = await findLiveGrant(ctx.admin, row);
      if (live.error || !live.data) return hulcError(live.error ? mapHulcDbError(live.error, "grant find") : "server_error");
      grant = live.data;
      if (value.role === "host") {
        const extended = await extendGrant(ctx.admin, live.data.id, laterExpiry(live.data.expires_at, expiresAt));
        if (extended.error) return hulcError(mapHulcDbError(extended.error, "grant extend"));
        grant = extended.data;
      }
    }
  }

  if (value.role === "host" && value.nightId) {
    const host = await addNightHost(ctx.admin, value.nightId, invitee.userId, ctx.userId);
    // The grant stands and the account is left inert (no email yet); the same
    // invite again finds the grant, adds the night and sends the email.
    if (host.error) return hulcError(mapHulcDbError(host.error, "night host"));
  }

  // Last: the setup email, only after the grant (and the night) are written.
  // Anyone who has not finished setup gets it, so a re-invite resends it.
  if (invitee.needsSetup) {
    await sendInviteEmail(ctx.admin, {
      userId: invitee.userId,
      email: lookup.email,
      firstName: value.firstName,
      invitedBy: ctx.userId,
      roleLabel: ROLE_LABEL[value.role],
    });
  }

  // The same body for a new address and an existing account; 201 only when a new grant was written.
  const invite: HulcInviteResult = { status: "invited" };
  // The caller just supplied this address and may manage the grant: show who it is.
  const [shown] = await withGrantees(ctx, [grant], { id: target.campusId ?? "", region_id: target.regionId ?? "" });
  return hulcJson({ grant: shown ?? toGrant(grant), invite }, created ? 201 : 200);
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
  const [grant] = await withGrantees(ctx, [revoked.data], found.data.campus_id ? { id: found.data.campus_id, region_id: regionId ?? "" } : null);
  return hulcJson({ grant: grant ?? toGrant(revoked.data) });
}
