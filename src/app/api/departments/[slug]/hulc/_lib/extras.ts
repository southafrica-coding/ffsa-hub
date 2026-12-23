// Delta 3 routes (Hub UI's gaps): pickers, host QR, my people, unassign, and
// the volunteer agreement. All provisional pending Jack. Handlers live here;
// the route files only unwrap params.

import "server-only";

import { z } from "zod";
import {
  HULC_ASSIGNER_ROLES,
  HULC_INBOX_ROLES,
  HULC_NIGHT_CREATE_ROLES,
  type HulcAgreementResult,
  type HulcAgreementStatus,
  type HulcAssignResult,
  type HulcHeldCapture,
  type HulcCampusOption,
  type HulcConnectLink,
  type HulcMyPerson,
  type HulcNightTypeOption,
  type HulcRole,
} from "@/lib/hulc/contract";
import { agreementStatus, hulcAgreementRequired } from "@/lib/hulc/agreement";
import { HULC_CONNECT_PAGE_PREFIX } from "@/lib/hulc/contract";
import { hulcError, hulcJson, mapHulcDbError } from "@/lib/hulc/http";
import { displayName, reasonLine } from "@/lib/hulc/inbox";
import {
  agreementStorageMissing,
  assignOwner,
  attachHeldCapture,
  canRunNight,
  confirmReconnect,
  getLiveNightLink,
  getPersonForAssign,
  ensureNightLink,
  listActiveCampuses,
  listNightHeldCaptures,
  listMyPeople,
  listNightTypes,
  readNightState,
  acceptAgreement,
  currentAgreementVersion,
  type NightLinkRow,
} from "@/lib/hulc/store";
import { grantsCoverCampus } from "@/lib/hulc/viewer";
import {
  buildWhatsAppTemplate,
  myPeopleOverdue,
  readCampusNames,
  readNoContact,
  readSenderFirstName,
  readVisiblePhones,
  HULC_OVERDUE_HOURS,
  type HulcFollowUpExtras,
} from "./overdue";
import { bad, body, campusFor, covers, isUuid, openHulc } from "./handlers";

/* ------------------------------ pickers -------------------------------- */

const ROLE_ORDER: readonly HulcRole[] = ["national_admin", "captain", "core_team", "host", "follow_up_helper", "member"];

/**
 * RLS lets every HULC role holder read every campus, so the list is narrowed
 * HERE to the campuses the caller's own live grants cover (national: all;
 * region: that region; campus: that campus). An FFSA admin sees all active campuses.
 */
export async function campusesRoute(_request: Request, slug: string) {
  const opened = await openHulc(slug, { open: true });
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const rows = await listActiveCampuses(ctx.supabase);
  if (rows.error) return hulcError(mapHulcDbError(rows.error, "campus list"));
  const campuses: HulcCampusOption[] = rows.data
    .filter((c) => ctx.viewer.isFfsaAdmin || grantsCoverCampus(ctx.viewer.grants, c, ROLE_ORDER))
    .map((c) => {
      const roles = ROLE_ORDER.filter((role) => grantsCoverCampus(ctx.viewer.grants, c, [role]));
      return {
        id: c.id,
        name: c.name,
        regionId: c.region_id,
        city: c.city,
        roles: [...roles],
        can: {
          inbox: covers(ctx, c, HULC_INBOX_ROLES),
          createNight: covers(ctx, c, HULC_NIGHT_CREATE_ROLES),
          assign: covers(ctx, c, HULC_ASSIGNER_ROLES),
          manageTeam: covers(ctx, c, HULC_ASSIGNER_ROLES),
        },
      };
    });
  return hulcJson({ campuses });
}

/** Night types for the "open a night" picker. Active only, in Data's order (RLS: any HULC role holder). */
export async function nightTypesRoute(_request: Request, slug: string) {
  const opened = await openHulc(slug, { open: true });
  if ("response" in opened) return opened.response;
  const rows = await listNightTypes(opened.ctx.supabase);
  if (rows.error) return hulcError(mapHulcDbError(rows.error, "night types"));
  const nightTypes: HulcNightTypeOption[] = rows.data.map((t) => ({ id: t.id, slug: t.slug, name: t.name, countsResponses: t.counts_responses }));
  return hulcJson({ nightTypes });
}

/* ------------------------------ my people ------------------------------ */

/** Core team "my people": owner = me, session client, so Data's RLS decides what the owner may read. */
export async function myPeopleRoute(_request: Request, slug: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const rows = await listMyPeople(ctx.supabase, ctx.userId);
  if (rows.error) return hulcError(mapHulcDbError(rows.error, "my people"));
  const ids = rows.data.map((row) => row.id);
  const now = Date.now();
  const [phones, campuses, noContact, senderFirstName] = await Promise.all([
    readVisiblePhones(ctx.supabase, ids),
    readCampusNames(ctx.supabase, rows.data.map((row) => row.campus_id ?? "")),
    readNoContact(ctx.supabase, ids),
    readSenderFirstName(ctx.supabase, ctx.userId),
  ]);
  const people: Array<HulcMyPerson & HulcFollowUpExtras> = rows.data.map((row) => ({
    id: row.id,
    campusId: row.campus_id ?? "",
    displayName: displayName(row.first_name, row.last_name),
    stage: row.stage,
    sideState: row.side_state,
    source: row.first_source,
    summary: row.is_minor ? reasonLine({ ...row, responses: [] }) : reasonLine(row),
    isMinor: row.is_minor,
    createdAt: row.created_at,
    ownerAssignedAt: row.owner_assigned_at,
    nextStep: row.next_step,
    nextStepAt: row.next_step_at,
    ...myPeopleOverdue(row, now),
    // Same rule as the person screen: no link for minors or people marked no contact.
    whatsappTemplate: buildWhatsAppTemplate({
      firstName: row.first_name,
      senderFirstName,
      campusName: campuses.get(row.campus_id ?? "") ?? null,
      phone: row.is_minor || noContact.has(row.id) ? null : (phones.get(row.id) ?? null),
    }),
  }));
  return hulcJson({ people, overdueAfterHours: HULC_OVERDUE_HOURS });
}

/* ------------------------------ unassign ------------------------------- */

/**
 * Owner -> nobody (back to the campus inbox).
 *  - Captain / national admin / FFSA admin covering the campus: Data's hulc_assign_owner(person, NULL) with the session.
 *  - The person's current owner letting go: the same RPC (484 allows NULL for the current owner). No service-role write.
 *  - Anyone else: 403.
 */
export async function unassignRoute(_request: Request, slug: string, personId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  if (!isUuid(personId)) return hulcError("not_found");
  const person = await getPersonForAssign(ctx.supabase, personId);
  if (person.error) return hulcError(mapHulcDbError(person.error, "unassign read"));
  if (!person.data || !person.data.campus_id) return hulcError("not_found");
  const found = await campusFor(ctx, person.data.campus_id);
  if ("response" in found) return found.response;

  const manager = covers(ctx, found.campus, HULC_ASSIGNER_ROLES);
  const isOwner = person.data.owner_user_id === ctx.userId;
  if (!manager && !isOwner) return hulcError("forbidden");
  // Nothing to undo: answer as a normal success so a double tap is harmless.
  if (!person.data.owner_user_id) {
    const result: HulcAssignResult = { id: person.data.id, ownerUserId: null, stage: person.data.stage };
    return hulcJson({ person: result });
  }
  // Data's hulc_assign_owner (484): a manager, or the person's current owner, may pass NULL.
  // The RPC keeps next_step, clears next_step_at, and the 481 trigger writes the timeline.
  const saved = await assignOwner(ctx.supabase, personId, null);
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "unassign"));
  const result: HulcAssignResult = { id: saved.data.id, ownerUserId: saved.data.owner_user_id, stage: saved.data.stage };
  return hulcJson({ person: result });
}

/* ------------------------------ host QR -------------------------------- */

const rotateSchema = z.object({ rotate: z.boolean().optional() }).strict();

function toLink(row: NightLinkRow, request: Request): HulcConnectLink {
  const path = `${HULC_CONNECT_PAGE_PREFIX}/${row.token}`;
  return { nightId: row.night_id, campusId: row.campus_id, token: row.token, path, url: new URL(path, new URL(request.url).origin).toString(), createdAt: row.created_at };
}

/** Who may see the night's QR: anyone who can run it (its hosts, captain, national admin, FFSA admin). Null = not allowed / not visible. */
async function nightForLink(slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened;
  if (!isUuid(nightId)) return { response: hulcError("not_found") };
  const state = await readNightState(opened.ctx.supabase, nightId);
  if (state.error) return { response: hulcError(mapHulcDbError(state.error, "link night")) };
  if (!state.data) return { response: hulcError("not_found") };
  const allowed = await canRunNight(opened.ctx.supabase, nightId);
  if (allowed.error) return { response: hulcError(mapHulcDbError(allowed.error, "link authz")) };
  if (!allowed.data) return { response: hulcError("forbidden") };
  return { ctx: opened.ctx, night: state.data.night };
}

export async function getNightLinkRoute(request: Request, slug: string, nightId: string) {
  const checked = await nightForLink(slug, nightId);
  if ("response" in checked) return checked.response;
  const link = await getLiveNightLink(checked.ctx.admin, nightId);
  if (link.error) return hulcError(mapHulcDbError(link.error, "link read"));
  return hulcJson({ link: link.data ? toLink(link.data, request) : null });
}

/**
 * Create the night's link if it has none (idempotent: a second call returns the
 * same one). { rotate: true } revokes it and mints a new token (a printed QR
 * stops working): captains / national admins / FFSA admins only, not hosts
 * (Backend still checks; Data r8 also enforces this in SQL with 42501, and a
 * closed night is HU004). Data's hulc_ensure_night_link does the create or
 * rotate in one transaction with the caller's session (night row locked).
 */
export async function postNightLinkRoute(request: Request, slug: string, nightId: string) {
  const checked = await nightForLink(slug, nightId);
  if ("response" in checked) return checked.response;
  const { ctx, night } = checked;
  const parsed = await body(request, rotateSchema);
  if ("response" in parsed) return parsed.response;
  const rotate = parsed.value.rotate === true;
  if (night.status === "closed") return hulcError("night_closed");
  const campus = await campusFor(ctx, night.campus_id);
  if ("response" in campus) return campus.response;
  if (rotate && !covers(ctx, campus.campus, HULC_ASSIGNER_ROLES)) return hulcError("forbidden");

  const made = await ensureNightLink(ctx.supabase, nightId, rotate);
  if (made.error) return hulcError(mapHulcDbError(made.error, "link ensure"));
  return hulcJson({ link: toLink(made.data, request) }, 201);
}

/* ------------------------------ agreement ------------------------------ */

/**
 * Never gated. Gate explicitly off (HULC_AGREEMENT_REQUIRED="false") and storage not applied yet:
 * { accepted: false, required: false } (nothing is blocked). Gate on (the default) and storage failing: 500,
 * never a fake "accepted".
 */
export async function getAgreementRoute(_request: Request, slug: string) {
  const opened = await openHulc(slug, { open: true });
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const check = await agreementStatus(ctx.supabase, ctx.userId, ctx.viewer.isFfsaAdmin);
  if (!check.ok) {
    if (!hulcAgreementRequired()) {
      const status: HulcAgreementStatus = { accepted: false, version: "", required: false };
      return hulcJson(status);
    }
    return hulcError("server_error");
  }
  return hulcJson(check.status);
}

const agreementSchema = z.object({ version: z.string().trim().min(1).max(64) }).strict();

/** Records acceptance of the CURRENT version for the caller: 201 { accepted: true }. Any other version string: 400 invalid_input. */
export async function postAgreementRoute(request: Request, slug: string) {
  const opened = await openHulc(slug, { open: true });
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const parsed = await body(request, agreementSchema);
  if ("response" in parsed) return parsed.response;
  const current = await currentAgreementVersion(ctx.supabase);
  if (current.error) {
    if (agreementStorageMissing(current.error)) console.error("[hulc] agreement version RPC missing (Data's 484 not applied)");
    return hulcError(mapHulcDbError(current.error, "agreement version"));
  }
  if (parsed.value.version !== current.data) {
    return hulcError("invalid_input", { fieldErrors: { version: "Please check this." }, version: current.data });
  }
  const saved = await acceptAgreement(ctx.supabase, current.data);
  if (saved.error) {
    if (agreementStorageMissing(saved.error)) console.error("[hulc] agreement storage missing (Data's 484 not applied)");
    return hulcError(mapHulcDbError(saved.error, "agreement record"));
  }
  const result: HulcAgreementResult = { accepted: true };
  return hulcJson(result, 201);
}

/* ------------- reconnect and held answers (Data efef1b18) -------------- */

// No content check on reason (min length, 500, trim). Out-of-scope callers
// must get the same 404 for a blank, zero-width, missing or over-long reason
// as for a real one (Data r10: scope first, then reason). Absent/null becomes
// "". A 10k body cap is only to bound the payload; Data's 22023 still decides
// empty / over-500 for in-scope callers.
const REASON_BODY_MAX = 10_000;
const reasonSchema = z.object({
  reason: z.preprocess((value) => (value === undefined || value === null ? "" : value), z.string().max(REASON_BODY_MAX)),
});

async function parseReasonBody(request: Request): Promise<{ value: { reason: string } } | { response: Response }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > REASON_BODY_MAX) return { response: bad({ body: "Please check this." }) };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { response: bad({ body: "Please check this." }) };
  }
  if (text.length > REASON_BODY_MAX) return { response: bad({ body: "Please check this." }) };
  let json: unknown = {};
  if (text.length) {
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      return { response: bad({ body: "Please check this." }) };
    }
  }
  const parsed = reasonSchema.safeParse(json ?? {});
  if (!parsed.success) return { response: bad({ body: "Please check this." }) };
  return { value: parsed.data };
}

/**
 * Confirm one reconnect request (by request id) with a reason. Data's
 * hulc_confirm_reconnect decides who may (captain / national admin in scope /
 * FFSA admin) and does everything in one transaction. The session client is
 * used, so RLS and the RPC are the authority. PROVISIONAL, pending Jack.
 */
export async function confirmReconnectRoute(request: Request, slug: string, requestId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(requestId)) return hulcError("not_found");
  const parsed = await parseReasonBody(request);
  if ("response" in parsed) return parsed.response;
  // Data r10: out-of-scope (not fully covering the person) is P0002 → 404 for any reason.
  // Empty / over-long reason is 22023 → 400 only after full scope. No uid is still 42501 → 403.
  const done = await confirmReconnect(opened.ctx.supabase, requestId, parsed.value.reason);
  if (done.error) return hulcError(done.error.code === "HU005" ? "minor_not_allowed" : mapHulcDbError(done.error, "confirm reconnect"));
  return hulcJson({ confirmed: true });
}

/** D4b: the night's held out-of-scope captures, for the campus's captain / national admin / FFSA admin. */
export async function listHeldCapturesRoute(_request: Request, slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(nightId)) return hulcError("not_found");
  const rows = await listNightHeldCaptures(opened.ctx.supabase, nightId);
  if (rows.error) return hulcError(mapHulcDbError(rows.error, "held captures"));
  const held: HulcHeldCapture[] = rows.data.map((r) => ({
    captureId: r.capture_id,
    source: r.source,
    capturedAt: r.captured_at,
    firstName: r.first_name,
    lastName: r.last_name ?? null,
    email: r.email ?? null,
    responses: r.responses ?? [],
    prayerNeed: r.prayer_need ?? null,
    appliedAt: r.applied_at ?? null,
  }));
  return hulcJson({ held });
}

/** Attach one held capture's answers (Data's hulc_attach_held_capture). Never says which person. */
export async function attachHeldRoute(request: Request, slug: string, nightId: string, captureId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(nightId) || !isUuid(captureId)) return hulcError("not_found");
  const parsed = await parseReasonBody(request);
  if ("response" in parsed) return parsed.response;
  // Same mapping as confirm (Data r10: out-of-scope is P0002 → 404 for any reason; 42501 still 403).
  const done = await attachHeldCapture(opened.ctx.supabase, captureId, parsed.value.reason);
  if (done.error) return hulcError(done.error.code === "HU005" ? "minor_not_allowed" : mapHulcDbError(done.error, "attach held"));
  return hulcJson({ attached: true });
}

