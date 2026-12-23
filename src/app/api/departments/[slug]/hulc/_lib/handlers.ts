// Signed-in HULC Follow-up API (Phase 1), one function per route. Route
// files next to this folder only unwrap params.
//
//   GET  /nights                    ?status= &campusId=
//   POST /nights                    HulcCreateNightBody
//   GET  /nights/:nightId
//   POST /nights/:nightId/counts    HulcCountBody (delta + optional idempotencyKey; value is legacy)
//   POST /nights/:nightId/guests    HulcAddGuestBody
//   POST /nights/:nightId/gaps      HulcExplainGapBody
//   POST /nights/:nightId/close
//   GET  /inbox                     ?campusId=
//   POST /people/:personId/assign   HulcAssignBody
//   (delta 3, in extras.ts: /campuses, /night-types, /my-people, /agreement,
//    /nights/:id/connect-link, /people/:id/unassign)
//
// Gate, in order: slug must be "hulk" and HULC_FOLLOW_UP_ENABLED "true"
// (else 404); signed in and active (401 / 403); canUseHulcFollowUp (else
// 404, the same as any department a viewer cannot open). Everything after
// that uses the caller's session (Data's RLS and 482 RPCs are the wall);
// the scope checks here only turn a refusal into a clear code. Service-role
// writes (nights, host-added guests) happen only after the caller was
// checked, as docs/contracts/hulc-phase1.md section 3 asks.

import "server-only";

import { z } from "zod";
import { normalizeEmail, normalizePhoneE164 } from "@/lib/phone";
import { hulcCrmContactId } from "@/lib/hulc/crm";
import { getRateLimiter, retryAfterSeconds } from "@/lib/rate-limit";
import { isOpened, openDepartment, type OpenedDepartment } from "@/lib/departments/internal/open";
import { readJson } from "@/lib/departments/http";
import {
  HULC_ASSIGNER_ROLES,
  HULC_COUNT_KINDS,
  HULC_DEPARTMENT_SLUG,
  HULC_GAP_KINDS,
  HULC_GAP_REASONS,
  HULC_INBOX_ROLES,
  HULC_NIGHT_CREATE_ROLES,
  HULC_NIGHT_STATUSES,
  HULC_RESPONSES,
  type HulcAddGuestResult,
  type HulcNightGuest,
  type HulcAssignResult,
  type HulcCloseResult,
  type HulcErrorCode,
  type HulcInbox,
  type HulcInboxPerson,
  type HulcRole,
  type HulcViewer,
} from "@/lib/hulc/contract";
import { agreementStatus, hulcAgreementRequired } from "@/lib/hulc/agreement";
import { hulcFollowUpEnabled } from "@/lib/hulc/flags";
import { requiredText } from "@/lib/hulc/text";
import { hulcError, hulcJson, mapHulcDbError } from "@/lib/hulc/http";
import { displayName, ownerOption, toInboxPerson } from "@/lib/hulc/inbox";
import { gapLines, toCounts, toNightDetail, toNightSummary } from "@/lib/hulc/nights";
import {
  activeConsentText,
  assignOwner,
  addNightCount,
  canRunNight,
  captureByKey,
  capturePerson,
  closeNight,
  createNight,
  explainGap,
  getCampus,
  getPersonForAssign,
  listCampusTeam,
  listHostNightPeople,
  listInboxPeople,
  linkPersonContact,
  listReconnectRequests,
  listNights,
  readNightCounts,
  readNightState,
  type CampusRow,
  type NightState,
} from "@/lib/hulc/store";
import { grantsCoverCampus, readHulcViewer } from "@/lib/hulc/viewer";
import {
  buildWhatsAppTemplate,
  HULC_OVERDUE_HOURS,
  inboxOverdue,
  readCampusNames,
  readSenderFirstName,
  readVisiblePhones,
  type HulcFollowUpExtras,
} from "./overdue";

export type Ctx = OpenedDepartment & { viewer: HulcViewer };

const statusCode = (status: number): HulcErrorCode =>
  status === 401 ? "not_authenticated" : status === 403 ? "forbidden" : status === 404 ? "not_found" : "server_error";

/**
 * `open: true` skips the volunteer agreement gate: the agreement routes and
 * the pickers that bootstrap the screens (/campuses, /night-types) use it.
 * Every other HULC route is gated unless HULC_AGREEMENT_REQUIRED is "false" (default on).
 */
export async function openHulc(slug: string, options: { open?: boolean } = {}): Promise<{ response: Response } | { ctx: Ctx }> {
  if (slug !== HULC_DEPARTMENT_SLUG || !hulcFollowUpEnabled()) return { response: hulcError("not_found") };
  const opened = await openDepartment(slug, "hulc");
  if (!isOpened(opened)) return { response: hulcError(statusCode(opened.response.status)) };
  const viewer = await readHulcViewer(opened.supabase, opened.userId);
  if (!viewer.canUseHulcFollowUp) return { response: hulcError("not_found") };
  if (!options.open && hulcAgreementRequired()) {
    const check = await agreementStatus(opened.supabase, opened.userId, viewer.isFfsaAdmin);
    if (!check.ok) return { response: hulcError("server_error") };
    if (check.status.required) return { response: hulcError("agreement_required") };
  }
  return { ctx: { ...opened, viewer } as Ctx };
}

export const uuid = z.string().uuid();
export const isUuid = (value: unknown): value is string => uuid.safeParse(value).success;

export function bad(fieldErrors: Record<string, string>) {
  return hulcError("invalid_input", { fieldErrors });
}

function issuesToFields(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "body");
    out[key] ??= "Please check this.";
  }
  return out;
}

export async function body<T>(request: Request, schema: z.ZodType<T>): Promise<{ value: T } | { response: Response }> {
  const read = await readJson(request);
  if (!read.ok) return { response: bad({ body: "Please check this." }) };
  const parsed = schema.safeParse(read.value ?? {});
  if (!parsed.success) return { response: bad(issuesToFields(parsed.error)) };
  return { value: parsed.data };
}

export function covers(ctx: Ctx, campus: Pick<CampusRow, "id" | "region_id">, roles: readonly HulcRole[]) {
  return ctx.viewer.isFfsaAdmin || grantsCoverCampus(ctx.viewer.grants, campus, roles);
}

export async function campusFor(ctx: Ctx, campusId: string): Promise<{ response: Response } | { campus: CampusRow }> {
  const campus = await getCampus(ctx.supabase, campusId);
  if (campus.error) return { response: hulcError(mapHulcDbError(campus.error, "campus read")) };
  if (!campus.data) return { response: hulcError("not_found") };
  return { campus: campus.data };
}

/* --------------------------------- nights -------------------------------- */

export async function listNightsRoute(request: Request, slug: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const campusId = url.searchParams.get("campusId");
  const fieldErrors: Record<string, string> = {};
  if (status && !(HULC_NIGHT_STATUSES as readonly string[]).includes(status)) fieldErrors.status = "Please check this.";
  if (campusId && !isUuid(campusId)) fieldErrors.campusId = "Please check this.";
  if (Object.keys(fieldErrors).length) return bad(fieldErrors);
  const rows = await listNights(opened.ctx.supabase, {
    status: (status as (typeof HULC_NIGHT_STATUSES)[number] | null) ?? undefined,
    campusId: campusId ?? undefined,
  });
  if (rows.error) return hulcError(mapHulcDbError(rows.error, "nights list"));
  return hulcJson({ nights: rows.data.map(toNightSummary) });
}

export const optionalText = (max: number) => z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(max).nullable().optional());

const createNightSchema = z.object({
  campusId: uuid,
  nightTypeId: uuid,
  title: optionalText(120),
  location: optionalText(200),
  startsAt: z.preprocess((v) => (v === "" ? null : v), z.string().datetime({ offset: true }).nullable().optional()),
});

/** Service-role insert (Data: nights are service-role writes) after the caller is shown to cover the campus. */
export async function createNightRoute(request: Request, slug: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const parsed = await body(request, createNightSchema);
  if ("response" in parsed) return parsed.response;
  const found = await campusFor(ctx, parsed.value.campusId);
  if ("response" in found) return found.response;
  if (!covers(ctx, found.campus, HULC_NIGHT_CREATE_ROLES)) return hulcError("forbidden");
  const now = Date.now();
  const startsAt = parsed.value.startsAt ?? new Date(now).toISOString();
  // A campus host who opens a night becomes its host (hulc_can_run_night). Captains and admins run nights by scope.
  const leads = ctx.viewer.isFfsaAdmin || grantsCoverCampus(ctx.viewer.grants, found.campus, ["national_admin", "captain"]);
  // Hosts: at most 3 night creates per caller per 24h epoch window (Lead, #844 r5). Captains and admins are not limited.
  if (!leads) {
    const limited = await hostNightCreateLimit(ctx.userId);
    if (limited) return limited;
  }
  const created = await createNight(
    ctx.admin,
    {
      campus_id: found.campus.id,
      night_type_id: parsed.value.nightTypeId,
      title: parsed.value.title ?? null,
      location: parsed.value.location ?? null,
      starts_at: startsAt,
      status: Date.parse(startsAt) > now + 60 * 60 * 1000 ? "scheduled" : "open",
      created_by: ctx.userId,
    },
    leads ? null : ctx.userId
  );
  if (created.error) return hulcError(mapHulcDbError(created.error, "night create"));
  return hulcJson({ night: toNightSummary(created.data) }, 201);
}

/**
 * Captains, national admins covering the campus and FFSA admins see the full
 * night summary (per-line added count, owner split at close). Hosts do not
 * (#844 review F1c). A failed campus read counts as "host": fail closed.
 */
async function seesFullSummary(ctx: Ctx, campusId: string): Promise<boolean> {
  if (ctx.viewer.isFfsaAdmin) return true;
  const campus = await getCampus(ctx.supabase, campusId);
  if (campus.error || !campus.data) return false;
  return covers(ctx, campus.data, HULC_ASSIGNER_ROLES);
}

async function readNight(ctx: Ctx, nightId: string): Promise<{ response: Response } | { state: NightState }> {
  if (!isUuid(nightId)) return { response: hulcError("not_found") };
  const state = await readNightState(ctx.supabase, nightId);
  if (state.error) return { response: hulcError(mapHulcDbError(state.error, "night read")) };
  if (!state.data) return { response: hulcError("not_found") };
  return { state: state.data };
}

export async function getNightRoute(_request: Request, slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const night = await readNight(opened.ctx, nightId);
  if ("response" in night) return night.response;
  return hulcJson({ night: toNightDetail(night.state, await seesFullSummary(opened.ctx, night.state.night.campus_id)) });
}

const IDEMPOTENCY_KEY = z.string().regex(/^[A-Za-z0-9_-]{16,100}$/);

const countSchema = z
  .object({
    kind: z.enum(HULC_COUNT_KINDS),
    delta: z.number().int().min(-1000).max(1000).refine((d) => d !== 0),
    idempotencyKey: IDEMPOTENCY_KEY.optional(),
  })
  .strict();

/**
 * { delta, idempotencyKey? } through Data's hulc_add_count (484): an atomic add, floored at 0, that checks the
 * caller can run the night and that it is not closed. Data requires a key, so a live tap (no key) gets a fresh
 * server key: an atomic add with no dedupe, which is right for a tap (a retried tap IS another tap). An offline
 * batch sends ONE summed delta with ONE key and reuses it on every retry: a repeat of the key answers the stored
 * result and changes nothing. The legacy absolute { value } path (hulc_set_count) is gone: the UI sends deltas.
 */
export async function countRoute(request: Request, slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(nightId)) return hulcError("not_found");
  const parsed = await body(request, countSchema);
  if ("response" in parsed) return parsed.response;
  const ctx = opened.ctx;
  const value = parsed.value;

  const saved = await addNightCount(ctx.supabase, nightId, value.kind, value.delta, value.idempotencyKey ?? crypto.randomUUID());
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "night count"));
  // A key replay returns Data's stored first result, which is stale if another
  // host added since. Prefer a fresh read of the current sums (S1); fall back
  // to the RPC result only if that read fails.
  const counts = await readNightCounts(ctx.supabase, nightId);
  if (counts.error) {
    // The fallback can be stale on a replay; log the failure (code only, no PII) and still answer.
    console.error("[hulc] night count re-read failed; returning the RPC result", counts.error.code ?? "error");
    return hulcJson({ counts: toCounts({ [value.kind]: saved.data }) });
  }
  return hulcJson({ counts: toCounts(counts.data) });
}

const guestSchema = z.object({
  // Optional: generated here when the client sent none, so Data can require a key.
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/).optional(),
  firstName: requiredText(80),
  lastName: optionalText(80),
  whatsapp: z.preprocess(
    (v) => (v === "" ? null : v),
    z.string().trim().max(40).refine((v) => normalizePhoneE164(v) != null).nullable().optional()
  ),
  email: optionalText(320),
  responses: z.array(z.enum(HULC_RESPONSES)).max(HULC_RESPONSES.length).optional(),
  consentConfirmed: z.boolean().optional(),
});

/**
 * Host adds a guest (adults only in phase 1). The caller's session must pass
 * hulc_can_run_night first; the capture itself is a service-role write with
 * captured_by = the host, as Data's contract asks. Same WhatsApp = same
 * person (a new capture on them).
 *
 * PROVISIONAL (Lead, 2 Dec; until POPIA sign-off; changes #844): with a
 * number, the host must confirm the guest agreed to the active consent text
 * (consentConfirmed), the capture snapshots that wording, and a NEW guest
 * gets a CRM row (name and contact only, no label) like a card.
 */
export const HULC_HOST_ADD_LIMIT = 60;
export const HULC_HOST_ADD_WINDOW_SECONDS = 60 * 60;
export const HULC_NIGHT_CREATE_HOST_LIMIT = 3;
export const HULC_NIGHT_CREATE_HOST_WINDOW_SECONDS = 60 * 60 * 24;

async function hostNightCreateLimit(userId: string): Promise<Response | null> {
  try {
    const hit = await getRateLimiter().hit(`hulc:nightcreate:${userId}`, {
      limit: HULC_NIGHT_CREATE_HOST_LIMIT,
      windowSeconds: HULC_NIGHT_CREATE_HOST_WINDOW_SECONDS,
    });
    if (hit.allowed) return null;
    return hulcError("rate_limited", undefined, { "Retry-After": String(retryAfterSeconds(hit)) });
  } catch {
    console.error("[hulc] night create limiter unavailable");
    return hulcError("server_error");
  }
}

async function hostAddLimit(userId: string): Promise<Response | null> {
  try {
    const hit = await getRateLimiter().hit(`hulc:hostadd:${userId}`, { limit: HULC_HOST_ADD_LIMIT, windowSeconds: HULC_HOST_ADD_WINDOW_SECONDS });
    if (hit.allowed) return null;
    return hulcError("rate_limited", undefined, { "Retry-After": String(retryAfterSeconds(hit)) });
  } catch {
    console.error("[hulc] host add limiter unavailable");
    return hulcError("server_error");
  }
}

export async function addGuestRoute(request: Request, slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const parsed = await body(request, guestSchema);
  if ("response" in parsed) return parsed.response;
  const night = await readNight(ctx, nightId);
  if ("response" in night) return night.response;
  if (night.state.night.status === "closed") return hulcError("night_closed");
  const may = await canRunNight(ctx.supabase, nightId);
  if (may.error) return hulcError(mapHulcDbError(may.error, "guest run check"));
  if (!may.data) return hulcError("forbidden");

  const whatsapp = parsed.value.whatsapp ? normalizePhoneE164(parsed.value.whatsapp) : null;
  const email = whatsapp && parsed.value.email ? normalizeEmail(parsed.value.email) : null;
  if (parsed.value.email && whatsapp && !email) return bad({ email: "Please check this." });
  if (whatsapp && parsed.value.consentConfirmed !== true) return bad({ consentConfirmed: "Please confirm they agreed to be contacted." });
  // Offline retry of a guest already saved: answer as saved, write nothing,
  // and no id (#844 review N10: the key alone never reveals a person).
  const idempotencyKey = parsed.value.idempotencyKey ?? crypto.randomUUID();
  const seen = parsed.value.idempotencyKey ? await captureByKey(ctx.admin, idempotencyKey) : { data: null, error: null };
  if (seen.error) return hulcError(mapHulcDbError(seen.error, "guest idempotency"));
  if (seen.data) {
    const retry: HulcAddGuestResult = { outcome: "saved", noContact: !whatsapp };
    return hulcJson({ guest: retry }, 201);
  }

  // Per-host limit (F1): a host is a 7-day role and must not be able to test
  // numbers in bulk. Counted after authorisation and the retry check.
  const hostLimited = await hostAddLimit(ctx.userId);
  if (hostLimited) return hostLimited;

  // No lookup at all (F1): hulc_capture matches the number nationally and
  // decides scope itself, so the host-add path can't tell the host anything
  // about the number and has nothing to leak. An out-of-scope match keeps the
  // capture on the night with the typed name; its answers are held by Data.

  // Consent (PROVISIONAL, Lead 2 Dec): the host attests that the guest agreed
  // to be contacted. That is NOT the guest's own consent: Data stores it as
  // consent_attested_by_host (+ attested_by) and consent_given stays false.
  let hostAttested: { textId: string; wording: string; attestedBy: string } | null = null;
  if (whatsapp) {
    const text = await activeConsentText(ctx.admin, "en");
    if (text.error) return hulcError(mapHulcDbError(text.error, "guest consent"));
    if (!text.data) return hulcError("consent_unavailable");
    hostAttested = { textId: text.data.id, wording: text.data.body, attestedBy: ctx.userId };
  }
  const captured = await capturePerson(ctx.admin, {
    idempotencyKey,
    source: "host_added",
    campusId: night.state.night.campus_id,
    nightId,
    firstName: parsed.value.firstName,
    lastName: parsed.value.lastName ?? null,
    isMinor: false,
    schoolName: null,
    whatsappE164: whatsapp,
    email,
    guardianName: null,
    guardianWhatsappE164: null,
    guardianRelationship: null,
    responses: [...new Set(parsed.value.responses ?? [])],
    prayerNeed: null,
    // consent_given stays false: a host cannot give the guest's consent.
    consent: null,
    hostAttested,
    contactId: null,
    noContact: !whatsapp,
    actorUserId: ctx.userId,
  });
  if (captured.error) {
    // Data lets a live host of the night, a captain, a covering national admin or an FFSA admin
    // attest a guest's consent (efef1b18); anyone else gets 42501: say so, not a bare "forbidden".
    if (captured.error.code === "42501" && hostAttested) {
      return hulcError("forbidden", { fieldErrors: { whatsapp: "Only a host of this night, a captain or an admin can add a guest with a number. Ask a captain to add them." } });
    }
    return hulcError(mapHulcDbError(captured.error, "guest capture"));
  }
  // CRM row only AFTER the capture succeeded, and only for a person this add
  // just created (not a match, not out of scope, not a retry): no orphan CRM
  // rows. Source 'hulc:host_added'. A failure never fails the add.
  if (whatsapp && captured.data.outcome === "created" && captured.data.person_id) {
    const crmId = await hulcCrmContactId(ctx.admin, {
      firstName: parsed.value.firstName,
      lastName: parsed.value.lastName ?? null,
      whatsappE164: whatsapp,
      email,
      source: "hulc:host_added",
      actorUserId: ctx.userId,
    });
    if (crmId) {
      const linked = await linkPersonContact(ctx.admin, captured.data.person_id, crmId);
      if (linked.error) console.error("[hulc] guest crm link failed", linked.error.code ?? "error");
    }
  }
  // Same body whether created, matched (any campus) or already saved.
  const guest: HulcAddGuestResult = { outcome: "saved", noContact: !whatsapp };
  return hulcJson({ guest }, 201);
}

/**
 * The night's guest list for hosts and captains, through Data's
 * hulc_host_night_people (483): one row per capture with the first name, how
 * and when it came in, keyed by capture id. No person id and no stage (F1b).
 * Data leaves minors, opted-out and merged people out until its D5 change.
 * 42501 when the caller cannot run the night.
 */
export async function listGuestsRoute(_request: Request, slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(nightId)) return hulcError("not_found");
  const rows = await listHostNightPeople(opened.ctx.supabase, nightId);
  if (rows.error) return hulcError(mapHulcDbError(rows.error, "night guests"));
  // Keyed by capture id; never person_id or stage (F1b): nothing here may tell
  // a new number from a known one. Never join back to people.
  const guests: HulcNightGuest[] = rows.data.map((r) => ({
    captureId: r.capture_id,
    firstName: r.first_name,
    source: r.source,
    capturedAt: r.captured_at,
  }));
  return hulcJson({ guests });
}

const gapSchema = z.object({
  kind: z.enum(HULC_GAP_KINDS),
  reason: z.enum(HULC_GAP_REASONS),
  quantity: z.number().int().min(1).max(10_000).optional(),
  note: optionalText(500),
});

export async function explainGapRoute(request: Request, slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const parsed = await body(request, gapSchema);
  if ("response" in parsed) return parsed.response;
  const night = await readNight(opened.ctx, nightId);
  if ("response" in night) return night.response;
  if (night.state.night.status === "closed") return hulcError("night_closed");
  const quantity = parsed.value.quantity ?? 1;
  const line = gapLines(night.state.gaps, false).find((g) => g.kind === parsed.value.kind);
  // Nothing (or less) to explain: refuse rather than over-explain (Data also refuses quantity > missing with 22023).
  if (!line || line.missing < quantity) return bad({ kind: "There's no gap to explain here." });
  const saved = await explainGap(opened.ctx.supabase, {
    nightId,
    kind: parsed.value.kind,
    reason: parsed.value.reason,
    quantity,
    note: parsed.value.note ?? null,
  });
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "gap explain"));
  const after = await readNight(opened.ctx, nightId);
  if ("response" in after) return after.response;
  return hulcJson({ night: toNightDetail(after.state, await seesFullSummary(opened.ctx, after.state.night.campus_id)) });
}

async function gapRefusal(ctx: Ctx, nightId: string) {
  const fresh = await readNight(ctx, nightId);
  const full = "state" in fresh ? await seesFullSummary(ctx, fresh.state.night.campus_id) : false;
  const gaps = "state" in fresh ? gapLines(fresh.state.gaps, full).filter((g) => g.missing > 0) : [];
  return hulcError("gap_unresolved", { gaps });
}

export async function closeNightRoute(_request: Request, slug: string, nightId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const night = await readNight(opened.ctx, nightId);
  if ("response" in night) return night.response;
  const full = await seesFullSummary(opened.ctx, night.state.night.campus_id);
  const detail = toNightDetail(night.state, full);
  if (detail.status !== "closed" && !detail.canClose) {
    return hulcError("gap_unresolved", { gaps: detail.gaps.filter((g) => g.missing > 0) });
  }
  // Re-closing a closed night returns the same summary (Data), so it is not refused here.
  const closed = await closeNight(opened.ctx.supabase, nightId);
  if (closed.error) {
    const code = mapHulcDbError(closed.error, "night close");
    // Someone counted again between our read and the close: show the fresh gaps.
    if (code === "gap_unresolved") return gapRefusal(opened.ctx, nightId);
    return hulcError(code);
  }
  const after = await readNight(opened.ctx, nightId);
  if ("response" in after) return after.response;
  // F1c / Data r8: captains and admins get distinct people as peopleAdded, plus the owner split.
  // Hosts get capturesAdded = SQL people_added (distinct typed numbers). Owner split omitted.
  const result: HulcCloseResult = full
    ? { peopleAdded: closed.data.people_added, withOwner: closed.data.with_owner, waitingForOwner: closed.data.waiting_for_owner }
    : { capturesAdded: closed.data.people_added };
  return hulcJson({ night: toNightDetail(after.state, full), closed: result });
}

/* ------------------------------ inbox, assign ---------------------------- */

function inboxCampusId(ctx: Ctx, requested: string | null): string | null {
  if (requested) return requested;
  const campuses = new Set(
    ctx.viewer.grants
      .filter((g) => (HULC_INBOX_ROLES as readonly string[]).includes(g.role) && g.scopeType === "campus" && g.scopeId)
      .map((g) => g.scopeId as string)
  );
  return campuses.size === 1 ? [...campuses][0]! : null;
}

export async function inboxRoute(request: Request, slug: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  const requested = new URL(request.url).searchParams.get("campusId");
  if (requested && !isUuid(requested)) return bad({ campusId: "Please check this." });
  const campusId = inboxCampusId(ctx, requested);
  if (!campusId) return bad({ campusId: "Please pick a campus." });
  const found = await campusFor(ctx, campusId);
  if ("response" in found) return found.response;
  // Captains AND core team see the inbox (Jack, 2 Dec). Hosts and helpers do not.
  if (!covers(ctx, found.campus, HULC_INBOX_ROLES)) return hulcError("forbidden");
  const mayReverse = covers(ctx, found.campus, HULC_ASSIGNER_ROLES);
  const [people, team, reconnects] = await Promise.all([
    listInboxPeople(ctx.supabase, campusId),
    listCampusTeam(ctx.supabase, campusId),
    // Data's RLS gives this only to captains / national admins; core team gets [].
    mayReverse ? listReconnectRequests(ctx.supabase, campusId) : Promise.resolve({ data: [], error: null }),
  ]);
  if (people.error) return hulcError(mapHulcDbError(people.error, "inbox read"));
  if (team.error) return hulcError(mapHulcDbError(team.error, "inbox team"));
  if (reconnects.error) return hulcError(mapHulcDbError(reconnects.error, "inbox reconnect requests"));
  // Wave 4: 48h overdue flag + WhatsApp template. Phones come from the caller's
  // session, so at 'inbox' access (no phone) RLS returns none and only the
  // message is filled in.
  const now = Date.now();
  const inboxIds = people.data.map((row) => row.id);
  const [phones, campusNames, senderFirstName] = await Promise.all([
    readVisiblePhones(ctx.supabase, inboxIds),
    readCampusNames(ctx.supabase, [campusId]),
    readSenderFirstName(ctx.supabase, ctx.userId),
  ]);
  const inboxPeople: Array<HulcInboxPerson & HulcFollowUpExtras> = people.data.map((row) => ({
    ...toInboxPerson(row, team.data, now),
    ...inboxOverdue(row, now),
    whatsappTemplate: buildWhatsAppTemplate({
      firstName: row.first_name,
      senderFirstName,
      campusName: found.campus.name ?? campusNames.get(campusId) ?? null,
      phone: row.is_minor ? null : (phones.get(row.id) ?? null),
    }),
  }));
  const inbox: Omit<HulcInbox, "people"> & { people: typeof inboxPeople; overdueAfterHours: number } = {
    campusId,
    campusName: found.campus.name,
    people: inboxPeople,
    overdueAfterHours: HULC_OVERDUE_HOURS,
    owners: team.data.map(ownerOption),
    viewer: { userId: ctx.userId, canAssignOthers: mayReverse },
    reconnectRequests: reconnects.data.map((r) => {
      const person = Array.isArray(r.person) ? r.person[0] : r.person;
      return { id: r.id, personId: r.person_id, displayName: displayName(person?.first_name ?? "", person?.last_name ?? null), requestedAt: r.created_at };
    }),
  };
  return hulcJson(inbox);
}

const assignSchema = z.object({ ownerUserId: z.union([z.literal("me"), uuid]) });

/**
 * hulc_assign_owner with the caller's session. Data enforces the rules
 * (core team: only themselves, only from the inbox; HU001 cap; HU002
 * eligibility; HU009 opted out / merged); the checks here give clear codes.
 */
// Owners come from the campus team only (hulc_owner_load). FFSA admins can
// see and assign but are never owners: intended (Lead Q5, 2 Dec; Data to confirm).
export async function assignRoute(request: Request, slug: string, personId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  const ctx = opened.ctx;
  if (!isUuid(personId)) return hulcError("not_found");
  const parsed = await body(request, assignSchema);
  if ("response" in parsed) return parsed.response;
  const person = await getPersonForAssign(ctx.supabase, personId);
  if (person.error) return hulcError(mapHulcDbError(person.error, "assign read"));
  if (!person.data || !person.data.campus_id) return hulcError("not_found");
  const found = await campusFor(ctx, person.data.campus_id);
  if ("response" in found) return found.response;
  if (!covers(ctx, found.campus, HULC_INBOX_ROLES)) return hulcError("forbidden");

  const target = parsed.value.ownerUserId === "me" ? ctx.userId : parsed.value.ownerUserId;
  if (!covers(ctx, found.campus, HULC_ASSIGNER_ROLES)) {
    if (target !== ctx.userId) return hulcError("forbidden");
    if (person.data.owner_user_id) return hulcError("already_owned");
  }
  const saved = await assignOwner(ctx.supabase, personId, target);
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "assign"));
  const result: HulcAssignResult = { id: saved.data.id, ownerUserId: saved.data.owner_user_id, stage: saved.data.stage };
  return hulcJson({ person: result });
}
