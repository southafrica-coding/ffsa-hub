// Every HULC database touch Backend makes, in one place, against Hub Data's
// schema (migrations 479–482, NOT APPLIED; contract doc
// docs/contracts/hulc-phase1.md; types ./db-types.ts). Nothing here runs in
// production until those migrations are applied and the flags are turned
// on. Tests mock this module.
//
// Two clients:
//   - user: the caller's session. Reads go through Data's RLS; follow-up
//     writes (assign, counters, gaps, close) go through Data's 482 RPCs,
//     which check the caller themselves.
//   - admin: the service role. Only where the contract says writes are
//     service-role (capture, nights) and only AFTER the caller was checked
//     (connect token, or hulc_can_run_night / role cover with the session).

import type {
  HulcCampusRow,
  HulcCaptureInput,
  HulcCaptureResult,
  HulcCaptureSource,
  HulcCountKind,
  HulcGapKind,
  HulcGapReason,
  HulcGuardianRelationship,
  HulcHostPerson,
  HulcNightHeldCapture,
  HulcNightStatus,
  HulcNightTypeRow,
  HulcPersonRow,
  HulcResponse,
  HulcRoleRow,
  HulcRpcs,
} from "./db-types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Client = any;
export type DbError = { code?: string; message?: string; details?: string };
export type Result<T> = { data: T; error: null } | { data: null; error: DbError };

function fail<T>(error: DbError | null | undefined): Result<T> {
  return { data: null, error: error ?? { message: "unknown" } };
}
const ok = <T>(data: T): Result<T> => ({ data, error: null });

/* -------------------------------- roles -------------------------------- */

export type RoleRow = Pick<HulcRoleRow, "role" | "scope_type" | "region_id" | "campus_id" | "expires_at" | "revoked_at">;

/** The caller's own grants (RLS: a user reads their own hulc_roles rows). */
export async function listOwnRoles(user: Client, userId: string): Promise<Result<RoleRow[]>> {
  const { data, error } = await user
    .from("hulc_roles")
    .select("role, scope_type, region_id, campus_id, expires_at, revoked_at")
    .eq("user_id", userId)
    .is("revoked_at", null);
  if (error) return fail(error);
  return ok((data ?? []) as RoleRow[]);
}

/** Any live role (optionally one of `roles`) for auth.uid(). */
export async function callerHasRole(user: Client): Promise<Result<boolean>> {
  const { data, error } = await user.rpc("hulc_caller_has_role");
  if (error) return fail(error);
  return ok(data === true);
}

/** hulc_can_run_night with the caller's session (admin, national admin / captain in scope, live host). */
export async function canRunNight(user: Client, nightId: string): Promise<Result<boolean>> {
  const args: HulcRpcs["hulc_can_run_night"]["args"] = { p_night_id: nightId };
  const { data, error } = await user.rpc("hulc_can_run_night", args);
  if (error) return fail(error);
  return ok(data === true);
}

/* ------------------------------- campuses ------------------------------ */

export type CampusRow = Pick<HulcCampusRow, "id" | "name" | "region_id" | "is_active">;

export async function getCampus(client: Client, campusId: string): Promise<Result<CampusRow | null>> {
  const { data, error } = await client.from("hulc_campuses").select("id, name, region_id, is_active").eq("id", campusId).maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as CampusRow | null);
}

/* --------------------------- connect card (admin) ----------------------- */

export type ConnectLink = {
  campus_id: string;
  region_id: string;
  night_id: string | null;
  /** false when revoked, the campus is inactive, or the night is closed. */
  accepting: boolean;
};

/** Service role only: hulc_connect_links is never readable with a session. */
export async function resolveConnectLink(admin: Client, token: string): Promise<Result<ConnectLink | null>> {
  const { data, error } = await admin
    .from("hulc_connect_links")
    .select("campus_id, night_id, revoked_at, campus:hulc_campuses(region_id, is_active), night:hulc_nights(status)")
    .eq("token", token)
    .maybeSingle();
  if (error) return fail(error);
  if (!data) return ok(null);
  const campus = (Array.isArray(data.campus) ? data.campus[0] : data.campus) as { region_id: string; is_active: boolean } | null;
  const night = (Array.isArray(data.night) ? data.night[0] : data.night) as { status: HulcNightStatus } | null;
  if (!campus) return ok(null);
  return ok({
    campus_id: data.campus_id as string,
    region_id: campus.region_id,
    night_id: (data.night_id as string | null) ?? null,
    accepting: !data.revoked_at && campus.is_active && (!data.night_id || (night != null && night.status !== "closed")),
  });
}

export type ConsentText = { id: string; body: string };

/** The one active consent text for a locale. None yet: wording is pending POPIA sign-off. */
export async function activeConsentText(admin: Client, locale: "en" | "af" = "en"): Promise<Result<ConsentText | null>> {
  const { data, error } = await admin.from("hulc_consent_texts").select("id, body").eq("locale", locale).eq("is_active", true).maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as ConsentText | null);
}

/* ------------------------------- capture ------------------------------- */

export async function captureKeySeen(admin: Client, idempotencyKey: string): Promise<Result<boolean>> {
  const { data, error } = await admin.from("hulc_captures").select("id").eq("idempotency_key", idempotencyKey).limit(1);
  if (error) return fail(error);
  return ok((data ?? []).length > 0);
}

/** The person an idempotency key was already saved for (offline retry), or null. */
export type SavedCapture = { person_id: string | null; night_id: string | null; captured_by: string | null };

export async function captureByKey(admin: Client, idempotencyKey: string): Promise<Result<SavedCapture | null>> {
  const { data, error } = await admin.from("hulc_captures").select("person_id, night_id, captured_by").eq("idempotency_key", idempotencyKey).limit(1);
  if (error) return fail(error);
  const row = (data ?? [])[0] as Partial<SavedCapture> | undefined;
  // person_id is null on an out-of-scope match (D4): the capture still exists.
  return ok(row ? { person_id: row.person_id ?? null, night_id: row.night_id ?? null, captured_by: row.captured_by ?? null } : null);
}

export type CaptureInput = {
  idempotencyKey: string;
  source: HulcCaptureSource;
  campusId: string;
  nightId: string | null;
  firstName: string;
  lastName: string | null;
  isMinor: boolean;
  schoolName: string | null;
  /** Adults only (HU005 for minors). */
  whatsappE164: string | null;
  email: string | null;
  /** Minors only (HU006 for adults). */
  guardianName: string | null;
  guardianWhatsappE164: string | null;
  guardianRelationship: HulcGuardianRelationship | null;
  /** Adults only (HU005). */
  responses: HulcResponse[];
  prayerNeed: string | null;
  consent: { textId: string; wording: string } | null;
  /**
   * Host-added guest (PROVISIONAL, Lead 2 Dec): the host attests the guest
   * agreed to be contacted. Sent as Data's separate flag
   * consent_attested_by_host + attested_by (357930ee); consent_given stays
   * false. The wording the host confirmed is kept in consent_wording with its
   * text id. Ignored when consent is set.
   */
  hostAttested?: { textId: string; wording: string; attestedBy: string } | null;
  /**
   * Under-18s: the guardian-aware tick's wording (PROVISIONAL). Stored as
   * consent_wording with consent_given = false. Ignored when consent is set.
   */
  awarenessWording?: string | null;
  /** CRM contacts.id; always null for minors (hulc_people_minor_no_crm). */
  contactId: string | null;
  noContact: boolean;
  /** Acting user (host); null for the public card. */
  actorUserId: string | null;
};

export type CaptureOutcome = {
  /** Null on an out-of-scope match (D4): never treat that as a created person. */
  person_id: string | null;
  outcome: HulcCaptureResult["outcome"];
  owner_user_id: string | null;
  capture_id: string;
  /** The number belongs to a person outside this campus. The capture stays on the night; Data holds the answers (F2). */
  out_of_scope_match: boolean;
  /** Opted-out person, consented card: they stay opted out; a captain sees a reconnect request. */
  reconnect_requested: boolean;
};

function captureRpcInput(input: CaptureInput): HulcCaptureInput {
  const p: HulcCaptureInput = {
    idempotency_key: input.idempotencyKey,
    source: input.source,
    campus_id: input.campusId,
    first_name: input.firstName,
    is_minor: input.isMinor,
    no_contact: input.noContact,
  };
  if (input.nightId) p.night_id = input.nightId;
  if (input.lastName) p.last_name = input.lastName;
  if (input.isMinor) {
    if (input.schoolName) p.school_name = input.schoolName;
    if (input.guardianName) p.guardian_name = input.guardianName;
    if (input.guardianWhatsappE164) p.guardian_whatsapp_e164 = input.guardianWhatsappE164;
    if (input.guardianRelationship) p.guardian_relationship = input.guardianRelationship;
  } else {
    if (input.whatsappE164) p.whatsapp_e164 = input.whatsappE164;
    if (input.email) p.email = input.email;
    if (input.contactId) p.contact_id = input.contactId;
    // F2: always sent. For an out-of-scope match or an opted-out person
    // hulc_capture HOLDS them (hulc_held_answers); the app never writes
    // answers onto a person itself.
    if (input.responses.length > 0) p.responses = [...new Set(input.responses)];
    if (input.prayerNeed) p.prayer_need = input.prayerNeed;
  }
  if (input.consent) {
    p.consent_given = true;
    p.consent_text_id = input.consent.textId;
    p.consent_wording = input.consent.wording;
  } else if (input.hostAttested) {
    p.consent_text_id = input.hostAttested.textId;
    p.consent_wording = input.hostAttested.wording;
    p.consent_attested_by_host = true;
    p.attested_by = input.hostAttested.attestedBy;
  } else if (input.awarenessWording) {
    // Under-18 guardian-aware tick (PROVISIONAL): wording snapshot, consent_given stays false.
    p.consent_wording = input.awarenessWording;
  }
  if (input.actorUserId) p.captured_by = input.actorUserId;
  return p;
}

/**
 * Service-role capture through Data's hulc_capture(p jsonb) (483): one
 * transaction, its own number / key dedupe and race retry, so no orphan
 * people and no "already saved" capture without its answers (#844 review
 * must-fix 2, resolved). It never writes contacts: the CRM row is made
 * first (adults only) and its id passed in.
 *
 * No pre-lookup (Data b7b4446b): phone matching, scope and placement are
 * all inside hulc_capture. An out-of-scope match (another campus, or a
 * campus-less person) stays on the night with person_id and owner NULL and
 * its answers held. An opted-out person stays opted out; a consented card
 * files a reconnect request (reconnect_requested). Backend sends neither
 * match_other_campus nor self_consent_reopen (both are no-ops now).
 *
 * Errors: 22023 / 23514 / HU005 / HU006 invalid_input, HU004 night_closed,
 * 23503 server_error, 42501 forbidden.
 */
export async function capturePerson(admin: Client, input: CaptureInput): Promise<Result<CaptureOutcome>> {
  const args: HulcRpcs["hulc_capture"]["args"] = { p: captureRpcInput(input) };
  const { data, error } = await admin.rpc("hulc_capture", args);
  if (error) return fail(error);
  const row = (Array.isArray(data) ? data[0] : data) as HulcCaptureResult | undefined;
  if (!row?.outcome || !row.capture_id) return fail({ code: "P0001", message: "capture returned nothing" });
  const outOfScope = row.out_of_scope_match === true;
  // person_id is null exactly when out_of_scope_match: anything else is a broken answer.
  if (!outOfScope && !row.person_id) return fail({ code: "P0001", message: "capture returned no person" });
  return ok({
    person_id: outOfScope ? null : row.person_id,
    outcome: row.outcome,
    owner_user_id: outOfScope ? null : (row.owner_user_id ?? null),
    capture_id: row.capture_id,
    out_of_scope_match: outOfScope,
    reconnect_requested: row.reconnect_requested === true,
  });
}

/**
 * Link a CRM contact to a person AFTER the capture succeeded (Lead 2 Dec):
 * the CRM row is created only once hulc_capture returned a created person,
 * so a refused / matched / out-of-scope capture can never leave an orphan
 * CRM row. Same rule Data's RPC applies to an in-scope match: only when the
 * person has no contact yet and is not a minor. Idempotent. Service role.
 */
export async function linkPersonContact(admin: Client, personId: string, contactId: string): Promise<Result<boolean>> {
  const { data, error } = await admin
    .from("hulc_people")
    .update({ contact_id: contactId })
    .eq("id", personId)
    .eq("is_minor", false)
    .is("contact_id", null)
    .select("id");
  if (error) return fail(error);
  return ok((data ?? []).length > 0);
}

/* ----------------------- reconnect requests (D-reconnect) ----------------------- */

// Read more rows than are shown, so repeated resubmits for one person can't push others out.
const RECONNECT_FETCH_LIMIT = 1000;
const RECONNECT_SHOW_LIMIT = 100;

export type ReconnectRequestRow = {
  id: string;
  person_id: string;
  created_at: string;
  person: { first_name: string; last_name: string | null; campus_id: string | null } | { first_name: string; last_name: string | null; campus_id: string | null }[] | null;
};

/**
 * Open "wants to reconnect" requests for a campus, with the caller's own
 * session: Data's RLS lets only captains / national admins in scope (or an
 * FFSA admin) read hulc_reconnect_requests. No service role, no contact data.
 */
export async function listReconnectRequests(user: Client, campusId: string): Promise<Result<ReconnectRequestRow[]>> {
  const { data, error } = await user
    .from("hulc_reconnect_requests")
    .select("id, person_id, created_at, person:hulc_people!inner(first_name, last_name, campus_id)")
    .eq("person.campus_id", campusId)
    .is("resolved_at", null)
    .order("created_at", { ascending: true })
    .limit(RECONNECT_FETCH_LIMIT);
  if (error) return fail(error);
  // One row per person while a request is open (resubmits stack in the table):
  // keep the oldest unresolved one, oldest first, then cap what the inbox shows.
  const seen = new Set<string>();
  const unique: ReconnectRequestRow[] = [];
  for (const row of (data ?? []) as unknown as ReconnectRequestRow[]) {
    if (seen.has(row.person_id)) continue;
    seen.add(row.person_id);
    unique.push(row);
  }
  return ok(unique.slice(0, RECONNECT_SHOW_LIMIT));
}

/* -------------------------------- nights ------------------------------- */

export type NightRow = {
  id: string;
  campus_id: string;
  title: string | null;
  location: string | null;
  starts_at: string;
  status: HulcNightStatus;
  campus: { name: string } | null;
  night_type: { name: string } | null;
};

const NIGHT_COLUMNS =
  "id, campus_id, title, location, starts_at, status, campus:hulc_campuses(name), night_type:hulc_night_types(name)";

export async function listNights(user: Client, filter: { status?: HulcNightStatus; campusId?: string }): Promise<Result<NightRow[]>> {
  let query = user.from("hulc_nights").select(NIGHT_COLUMNS);
  if (filter.status) query = query.eq("status", filter.status);
  if (filter.campusId) query = query.eq("campus_id", filter.campusId);
  const { data, error } = await query.order("starts_at", { ascending: false }).limit(100);
  if (error) return fail(error);
  return ok((data ?? []) as NightRow[]);
}

/** Service role, after Backend checked the caller covers the campus. A host who creates a night is added as its host. */
export async function createNight(
  admin: Client,
  row: {
    campus_id: string;
    night_type_id: string;
    title: string | null;
    location: string | null;
    starts_at: string;
    status: "scheduled" | "open";
    created_by: string;
  },
  hostUserId: string | null
): Promise<Result<NightRow>> {
  const { data, error } = await admin.from("hulc_nights").insert(row).select(NIGHT_COLUMNS).single();
  if (error) return fail(error);
  if (hostUserId) {
    const host = await admin.from("hulc_night_hosts").insert({ night_id: data.id, user_id: hostUserId, added_by: hostUserId });
    if (host.error) return fail(host.error);
  }
  return ok(data as NightRow);
}

export type GapStatusRow = HulcRpcs["hulc_night_gap_status"]["returns"][number];

export type NightState = {
  night: NightRow;
  counts: Partial<Record<HulcCountKind, number>>;
  gaps: GapStatusRow[];
  added: Record<HulcCaptureSource, number>;
};

/** Everything the host and close screens need. Null when the night is not visible (RLS) or missing. */
export async function readNightState(user: Client, nightId: string): Promise<Result<NightState | null>> {
  const night = await user.from("hulc_nights").select(NIGHT_COLUMNS).eq("id", nightId).maybeSingle();
  if (night.error) return fail(night.error);
  if (!night.data) return ok(null);
  const [counts, gaps, captures] = await Promise.all([
    user.from("hulc_night_counts").select("kind, value").eq("night_id", nightId),
    user.rpc("hulc_night_gap_status", { p_night_id: nightId } satisfies HulcRpcs["hulc_night_gap_status"]["args"]),
    // Hosts can't SELECT captures (483): counts come from Data's RPC.
    user.rpc("hulc_night_capture_counts", { p_night_id: nightId } satisfies HulcRpcs["hulc_night_capture_counts"]["args"]),
  ]);
  if (counts.error) return fail(counts.error);
  if (gaps.error) return fail(gaps.error);
  if (captures.error) return fail(captures.error);
  const added: Record<HulcCaptureSource, number> = { connect_card: 0, host_added: 0, after_the_night: 0 };
  const tally = (Array.isArray(captures.data) ? captures.data[0] : captures.data) as
    | HulcRpcs["hulc_night_capture_counts"]["returns"][number]
    | undefined;
  if (tally) {
    added.connect_card = tally.connect_card ?? 0;
    added.host_added = tally.host_added ?? 0;
    added.after_the_night = tally.after_the_night ?? 0;
  }
  return ok({
    night: night.data as NightRow,
    counts: Object.fromEntries(((counts.data ?? []) as { kind: HulcCountKind; value: number }[]).map((r) => [r.kind, r.value])),
    gaps: (gaps.data ?? []) as GapStatusRow[],
    added,
  });
}

/**
 * Add to a count: atomic, floored at 0, 1 <= |delta| <= 1000 (Data's hulc_add_count, 484). The key is required
 * ([A-Za-z0-9_-]{16,100}); a repeat of (night, kind, key) changes nothing and the RPC returns the stored first
 * result. The route re-reads the current sums and answers with those (S1).
 */
export async function addNightCount(user: Client, nightId: string, kind: HulcCountKind, delta: number, idempotencyKey: string): Promise<Result<number>> {
  const args: HulcRpcs["hulc_add_count"]["args"] = { p_night_id: nightId, p_kind: kind, p_delta: delta, p_idempotency_key: idempotencyKey };
  const { data, error } = await user.rpc("hulc_add_count", args);
  if (error) return fail(error);
  return ok(typeof data === "number" ? data : 0);
}

/** Host guest list (483): host-level fields only; no minors, opted-out or merged people. */
export async function listHostNightPeople(user: Client, nightId: string): Promise<Result<HulcHostPerson[]>> {
  const { data, error } = await user.rpc("hulc_host_night_people", { p_night_id: nightId } satisfies HulcRpcs["hulc_host_night_people"]["args"]);
  if (error) return fail(error);
  return ok((data ?? []) as HulcHostPerson[]);
}

export async function readNightCounts(user: Client, nightId: string): Promise<Result<Partial<Record<HulcCountKind, number>>>> {
  const { data, error } = await user.from("hulc_night_counts").select("kind, value").eq("night_id", nightId);
  if (error) return fail(error);
  return ok(Object.fromEntries(((data ?? []) as { kind: HulcCountKind; value: number }[]).map((r) => [r.kind, r.value])));
}

export async function explainGap(
  user: Client,
  args: { nightId: string; kind: HulcGapKind; reason: HulcGapReason; quantity: number; note: string | null }
): Promise<Result<string>> {
  const rpcArgs: HulcRpcs["hulc_explain_gap"]["args"] = {
    p_night_id: args.nightId,
    p_kind: args.kind,
    p_reason: args.reason,
    p_quantity: args.quantity,
    p_note: args.note,
  };
  const { data, error } = await user.rpc("hulc_explain_gap", rpcArgs);
  if (error) return fail(error);
  return ok(String(data ?? ""));
}

export type CloseRow = HulcRpcs["hulc_close_night"]["returns"][number];

export async function closeNight(user: Client, nightId: string): Promise<Result<CloseRow>> {
  const { data, error } = await user.rpc("hulc_close_night", { p_night_id: nightId } satisfies HulcRpcs["hulc_close_night"]["args"]);
  if (error) return fail(error);
  const row = (Array.isArray(data) ? data[0] : data) as CloseRow | undefined;
  if (!row) return fail({ code: "P0002", message: "not_found" });
  return ok(row);
}

/* --------------------------------- inbox ------------------------------- */

export type InboxPersonRow = Pick<
  HulcPersonRow,
  | "id"
  | "campus_id"
  | "first_name"
  | "last_name"
  | "stage"
  | "side_state"
  | "first_source"
  | "created_at"
  | "is_minor"
  | "owner_user_id"
> & {
  responses: Array<{ response: HulcResponse }> | null;
  captures: Array<{ night: { night_type: { name: string } | null } | null }> | null;
};

/** Unowned people on a campus inbox, oldest first. RLS gives core team 'inbox' access (no phone, no prayer). */
export async function listInboxPeople(user: Client, campusId: string): Promise<Result<InboxPersonRow[]>> {
  const { data, error } = await user
    .from("hulc_people")
    .select(
      "id, campus_id, first_name, last_name, stage, side_state, first_source, created_at, is_minor, owner_user_id, responses:hulc_person_responses(response), captures:hulc_captures(night:hulc_nights(night_type:hulc_night_types(name)))"
    )
    .eq("campus_id", campusId)
    .eq("inbox_scope", "campus")
    .is("owner_user_id", null)
    .is("merged_into", null)
    .is("opted_out_at", null)
    .eq("no_contact", false)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) return fail(error);
  return ok((data ?? []) as InboxPersonRow[]);
}

export type PersonOwnerRow = Pick<HulcPersonRow, "id" | "campus_id" | "owner_user_id" | "stage">;

export async function getPersonForAssign(user: Client, personId: string): Promise<Result<PersonOwnerRow | null>> {
  const { data, error } = await user.from("hulc_people").select("id, campus_id, owner_user_id, stage").eq("id", personId).maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as PersonOwnerRow | null);
}

export type OwnerLoadRow = HulcRpcs["hulc_owner_load"]["returns"][number];
export type TeamRow = OwnerLoadRow & { display_name: string };

/**
 * hulc_owner_load with the caller's session (it checks the caller covers the campus), then names for exactly
 * those user ids through hulc_display_names with the same session (no service-role read of users).
 */
export async function listCampusTeam(user: Client, campusId: string): Promise<Result<TeamRow[]>> {
  const load = await user.rpc("hulc_owner_load", { p_campus_id: campusId } satisfies HulcRpcs["hulc_owner_load"]["args"]);
  if (load.error) return fail(load.error);
  const rows = (load.data ?? []) as OwnerLoadRow[];
  if (rows.length === 0) return ok([]);
  const names = await displayNames(user, rows.map((r) => r.user_id));
  if (names.error) return fail(names.error);
  return ok(rows.map((row) => ({ ...row, display_name: names.data.get(row.user_id) ?? "Team member" })));
}

export async function assignOwner(user: Client, personId: string, ownerUserId: string | null): Promise<Result<PersonOwnerRow>> {
  const args: HulcRpcs["hulc_assign_owner"]["args"] = { p_person_id: personId, p_owner_user_id: ownerUserId };
  let { data, error } = await user.rpc("hulc_assign_owner", args);
  // 40001 under non-default isolation: retry once (Data, 483).
  if (error?.code === "40001") ({ data, error } = await user.rpc("hulc_assign_owner", args));
  if (error) return fail(error);
  const row = (Array.isArray(data) ? data[0] : data) as PersonOwnerRow | undefined;
  if (!row?.id) return fail({ code: "P0002", message: "not_found" });
  return ok(row);
}

/* ------------------------- person follow-up (482) ----------------------- */

export type PersonAccessLevel = HulcRpcs["hulc_person_access"]["returns"];

export async function personAccess(user: Client, personId: string): Promise<Result<PersonAccessLevel>> {
  const { data, error } = await user.rpc("hulc_person_access", { p_person_id: personId } satisfies HulcRpcs["hulc_person_access"]["args"]);
  if (error) return fail(error);
  return ok(data === "full" || data === "inbox" || data === "host" ? data : null);
}

export type PersonDetailRow = Pick<
  HulcPersonRow,
  | "id"
  | "campus_id"
  | "first_name"
  | "last_name"
  | "is_minor"
  | "school_name"
  | "year_of_study"
  | "residence"
  | "stage"
  | "side_state"
  | "owner_user_id"
  | "next_step"
  | "next_step_at"
  | "no_contact"
  | "opted_out_at"
  | "merged_into"
  | "first_source"
  | "created_at"
> & { responses: Array<{ response: HulcResponse }> | null };

export async function readPerson(user: Client, personId: string): Promise<Result<PersonDetailRow | null>> {
  const { data, error } = await user
    .from("hulc_people")
    .select(
      "id, campus_id, first_name, last_name, is_minor, school_name, year_of_study, residence, stage, side_state, owner_user_id, next_step, next_step_at, no_contact, opted_out_at, merged_into, first_source, created_at, responses:hulc_person_responses(response)"
    )
    .eq("id", personId)
    .maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as PersonDetailRow | null);
}

export type PersonContactRow = {
  whatsapp_e164: string | null;
  email: string | null;
  shared_phone: boolean;
  guardian_name: string | null;
  guardian_whatsapp_e164: string | null;
  guardian_relationship: HulcGuardianRelationship | null;
};

/** 'full' access only (RLS). */
export async function readPersonContact(user: Client, personId: string): Promise<Result<PersonContactRow | null>> {
  const { data, error } = await user
    .from("hulc_person_contacts")
    .select("whatsapp_e164, email, shared_phone, guardian_name, guardian_whatsapp_e164, guardian_relationship")
    .eq("person_id", personId)
    .maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as PersonContactRow | null);
}

/** Prayer needs: 'full' access only (RLS). */
export async function readPrayerNeeds(user: Client, personId: string): Promise<Result<Array<{ body: string; created_at: string }>>> {
  const { data, error } = await user
    .from("hulc_person_private")
    .select("body, created_at")
    .eq("person_id", personId)
    .eq("kind", "prayer_need")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) return fail(error);
  return ok((data ?? []) as Array<{ body: string; created_at: string }>);
}

export type TimelineEntry = {
  kind: string;
  from_value: string | null;
  to_value: string | null;
  created_at: string;
  actor_user_id: string | null;
};

export async function readTimeline(user: Client, personId: string): Promise<Result<TimelineEntry[]>> {
  const { data, error } = await user
    .from("hulc_timeline")
    .select("kind, from_value, to_value, created_at, actor_user_id")
    .eq("person_id", personId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return fail(error);
  return ok((data ?? []) as TimelineEntry[]);
}

export async function setStage(
  user: Client,
  personId: string,
  stage: HulcRpcs["hulc_set_stage"]["args"]["p_stage"],
  sideState: HulcRpcs["hulc_set_stage"]["args"]["p_side_state"]
): Promise<Result<PersonOwnerRow>> {
  // 483: null keeps the current side state, "clear" clears it; opted out raises 22023 opt_out_locked.
  const args: HulcRpcs["hulc_set_stage"]["args"] = { p_person_id: personId, p_stage: stage, p_side_state: sideState ?? null };
  const { data, error } = await user.rpc("hulc_set_stage", args);
  if (error) return fail(error);
  const row = (Array.isArray(data) ? data[0] : data) as (PersonOwnerRow & { side_state?: string | null }) | undefined;
  if (!row?.id) return fail({ code: "P0002", message: "not_found" });
  return ok(row);
}

export async function setNextStep(
  user: Client,
  personId: string,
  nextStep: string | null,
  nextStepAt: string | null
): Promise<Result<{ id: string; next_step: string | null; next_step_at: string | null }>> {
  const args: HulcRpcs["hulc_set_next_step"]["args"] = { p_person_id: personId, p_next_step: nextStep, p_next_step_at: nextStepAt };
  const { data, error } = await user.rpc("hulc_set_next_step", args);
  if (error) return fail(error);
  const row = (Array.isArray(data) ? data[0] : data) as { id: string; next_step: string | null; next_step_at: string | null } | undefined;
  if (!row?.id) return fail({ code: "P0002", message: "not_found" });
  return ok(row);
}

export async function logContact(
  user: Client,
  args: { personId: string; channel: HulcRpcs["hulc_log_contact"]["args"]["p_channel"]; note: string | null; markContacted: boolean }
): Promise<Result<string>> {
  const rpcArgs: HulcRpcs["hulc_log_contact"]["args"] = {
    p_person_id: args.personId,
    p_channel: args.channel,
    p_note: args.note,
    p_mark_contacted: args.markContacted,
  };
  const { data, error } = await user.rpc("hulc_log_contact", rpcArgs);
  if (error) return fail(error);
  return ok(String(data ?? ""));
}

/** Captain / national admin action (483, PROVISIONAL pending Jack D1). Reason 1-500 chars (22023 if blank). HU001 if the owner is at the cap. */
export async function reverseOptOut(user: Client, personId: string, reason: string): Promise<Result<PersonOwnerRow>> {
  const args: HulcRpcs["hulc_reverse_opt_out"]["args"] = { p_person_id: personId, p_reason: reason };
  let { data, error } = await user.rpc("hulc_reverse_opt_out", args);
  if (error?.code === "40001") ({ data, error } = await user.rpc("hulc_reverse_opt_out", args));
  if (error) return fail(error);
  const row = (Array.isArray(data) ? data[0] : data) as PersonOwnerRow | undefined;
  if (!row?.id) return fail({ code: "P0002", message: "not_found" });
  return ok(row);
}

/**
 * hulc_access_log write with the caller's session. Not best effort: when a
 * view_contact / view_private write fails, callers do NOT return that data,
 * so nothing sensitive is ever shown unlogged.
 */
export async function logAccess(user: Client, personId: string, action: HulcRpcs["hulc_log_access"]["args"]["p_action"]): Promise<Result<true>> {
  const { error } = await user.rpc("hulc_log_access", { p_person_id: personId, p_action: action } satisfies HulcRpcs["hulc_log_access"]["args"]);
  if (error) return fail(error);
  return ok(true);
}

/* ------------------------- roles and invites (admin) -------------------- */

export type RoleGrantRow = Pick<
  HulcRoleRow,
  "id" | "user_id" | "role" | "scope_type" | "region_id" | "campus_id" | "expires_at" | "revoked_at"
>;

const ROLE_COLUMNS = "id, user_id, role, scope_type, region_id, campus_id, expires_at, revoked_at";

/** Live grants for a campus and its region (service role; the caller was checked first). */
export async function listGrantsForCampus(admin: Client, campus: { id: string; region_id: string }): Promise<Result<RoleGrantRow[]>> {
  const { data, error } = await admin
    .from("hulc_roles")
    .select(ROLE_COLUMNS)
    .is("revoked_at", null)
    .or(`campus_id.eq.${campus.id},region_id.eq.${campus.region_id}`)
    // Expired rows that were never revoked are not live grants.
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .order("granted_at", { ascending: true })
    .limit(500);
  if (error) return fail(error);
  return ok((data ?? []) as RoleGrantRow[]);
}

export async function getGrant(admin: Client, roleId: string): Promise<Result<RoleGrantRow | null>> {
  const { data, error } = await admin.from("hulc_roles").select(ROLE_COLUMNS).eq("id", roleId).maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as RoleGrantRow | null);
}

export async function insertGrant(
  admin: Client,
  row: Pick<HulcRoleRow, "user_id" | "role" | "scope_type" | "region_id" | "campus_id" | "expires_at" | "granted_by" | "note">
): Promise<Result<RoleGrantRow>> {
  const { data, error } = await admin.from("hulc_roles").insert(row).select(ROLE_COLUMNS).single();
  if (error) return fail(error);
  return ok(data as RoleGrantRow);
}

/** The live grant matching (user, role, area): the one hulc_roles_live_uidx keeps unique. */
export async function findLiveGrant(
  admin: Client,
  row: Pick<HulcRoleRow, "user_id" | "role" | "scope_type" | "region_id" | "campus_id">
): Promise<Result<RoleGrantRow | null>> {
  let query = admin.from("hulc_roles").select(ROLE_COLUMNS).eq("user_id", row.user_id).eq("role", row.role).eq("scope_type", row.scope_type).is("revoked_at", null);
  query = row.region_id ? query.eq("region_id", row.region_id) : query.is("region_id", null);
  query = row.campus_id ? query.eq("campus_id", row.campus_id) : query.is("campus_id", null);
  const { data, error } = await query.limit(1);
  if (error) return fail(error);
  return ok(((data ?? [])[0] ?? null) as RoleGrantRow | null);
}

export async function extendGrant(admin: Client, roleId: string, expiresAt: string | null): Promise<Result<RoleGrantRow>> {
  const { data, error } = await admin.from("hulc_roles").update({ expires_at: expiresAt }).eq("id", roleId).select(ROLE_COLUMNS).single();
  if (error) return fail(error);
  return ok(data as RoleGrantRow);
}

export async function revokeGrant(admin: Client, roleId: string, revokedBy: string): Promise<Result<RoleGrantRow>> {
  const { data, error } = await admin
    .from("hulc_roles")
    .update({ revoked_at: new Date().toISOString(), revoked_by: revokedBy })
    .eq("id", roleId)
    .is("revoked_at", null)
    .select(ROLE_COLUMNS)
    .maybeSingle();
  if (error) return fail(error);
  if (!data) return fail({ code: "P0002", message: "not_found" });
  return ok(data as RoleGrantRow);
}

export async function addNightHost(admin: Client, nightId: string, userId: string, addedBy: string): Promise<Result<true>> {
  const { error } = await admin.from("hulc_night_hosts").insert({ night_id: nightId, user_id: userId, added_by: addedBy });
  if (error && error.code !== "23505") return fail(error);
  return ok(true);
}

export type NightForHost = { id: string; campus_id: string; starts_at: string; status: HulcNightStatus };

export async function getNightForHost(admin: Client, nightId: string): Promise<Result<NightForHost | null>> {
  const { data, error } = await admin.from("hulc_nights").select("id, campus_id, starts_at, status").eq("id", nightId).maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as NightForHost | null);
}

export type HubUser = { id: string; email: string | null; first_name: string | null; is_active: boolean };

export async function findUserByEmailPattern(admin: Client, ilikePattern: string): Promise<Result<HubUser | null>> {
  // ilike is case-insensitive. Two accounts that differ only in case must not
  // error the invite: prefer the all-lower-case row, else the oldest active one.
  const { data, error } = await admin.from("users").select("id, email, first_name, is_active").ilike("email", ilikePattern).order("created_at", { ascending: true }).limit(5);
  if (error) return fail(error);
  const rows = (data ?? []) as HubUser[];
  const pick = rows.find((r) => r.email != null && r.email === r.email.toLowerCase() && r.is_active) ?? rows.find((r) => r.is_active) ?? rows[0] ?? null;
  return ok(pick);
}

/* ------------------------------- delta 3 ------------------------------- */

export type UserCard = { name: string; email: string | null };

/**
 * Data's hulc_display_names (484), with the caller's own session: display_name only, and only for users the
 * caller has a HULC reason to see (owners and timeline actors of people they can see, grantees in an area they
 * cover, themselves; FFSA admins all). Unknown or unauthorised ids are simply missing from the map.
 */
export async function displayNames(user: Client, ids: readonly string[]): Promise<Result<Map<string, string>>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return ok(new Map());
  const args: HulcRpcs["hulc_display_names"]["args"] = { p_user_ids: unique };
  const { data, error } = await user.rpc("hulc_display_names", args);
  if (error) return fail(error);
  const out = new Map<string, string>();
  for (const row of (data ?? []) as HulcRpcs["hulc_display_names"]["returns"]) {
    const name = (row.display_name ?? "").trim();
    if (name) out.set(row.user_id, name);
  }
  return ok(out);
}

/**
 * Display names (and emails) for exactly these user ids. Service role: the
 * staff-only users RLS would hide them from a core-team or captain session.
 * Callers decide who may be shown the email.
 */
export async function userCards(admin: Client, ids: readonly string[]): Promise<Result<Map<string, UserCard>>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return ok(new Map());
  const { data, error } = await admin.from("users").select("id, display_name, first_name, last_name, email").in("id", unique);
  if (error) return fail(error);
  const out = new Map<string, UserCard>();
  for (const u of (data ?? []) as { id: string; display_name: string | null; first_name: string | null; last_name: string | null; email: string | null }[]) {
    const name = (u.display_name || [u.first_name, u.last_name].filter(Boolean).join(" ")).trim() || "Team member";
    out.set(u.id, { name, email: u.email });
  }
  return ok(out);
}

/* campuses and night types (pickers): RLS lets any HULC role holder read all of them, so the caller's grants narrow the list in the route. */

export type CampusListRow = Pick<HulcCampusRow, "id" | "name" | "region_id" | "city">;

export async function listActiveCampuses(user: Client): Promise<Result<CampusListRow[]>> {
  const { data, error } = await user
    .from("hulc_campuses")
    .select("id, name, region_id, city")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true })
    .limit(500);
  if (error) return fail(error);
  return ok((data ?? []) as CampusListRow[]);
}

export type NightTypeRow = Pick<HulcNightTypeRow, "id" | "slug" | "name" | "counts_responses">;

export async function listNightTypes(user: Client): Promise<Result<NightTypeRow[]>> {
  const { data, error } = await user
    .from("hulc_night_types")
    .select("id, slug, name, counts_responses")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true })
    .limit(100);
  if (error) return fail(error);
  return ok((data ?? []) as NightTypeRow[]);
}

/* my people (core team): session client, RLS decides what the owner may read */

export type MyPersonRow = InboxPersonRow & {
  owner_assigned_at: string | null;
  next_step: string | null;
  next_step_at: string | null;
};

export async function listMyPeople(user: Client, userId: string): Promise<Result<MyPersonRow[]>> {
  const { data, error } = await user
    .from("hulc_people")
    .select(
      "id, campus_id, first_name, last_name, stage, side_state, first_source, created_at, is_minor, owner_user_id, owner_assigned_at, next_step, next_step_at, responses:hulc_person_responses(response), captures:hulc_captures(night:hulc_nights(night_type:hulc_night_types(name)))"
    )
    .eq("owner_user_id", userId)
    .is("merged_into", null)
    .is("opted_out_at", null)
    .order("owner_assigned_at", { ascending: false, nullsFirst: false })
    .limit(200);
  if (error) return fail(error);
  return ok((data ?? []) as MyPersonRow[]);
}

/* unassign: hulc_assign_owner(person, NULL) keeps next_step, clears next_step_at, and the 481 trigger writes the timeline */

/* host QR: hulc_connect_links has no user policy; reads are service role, create / rotate is Data's hulc_ensure_night_link */

export type NightLinkRow = { id: string; token: string; campus_id: string; night_id: string; created_at: string };
const LINK_COLUMNS = "id, token, campus_id, night_id, created_at";

export async function getLiveNightLink(admin: Client, nightId: string): Promise<Result<NightLinkRow | null>> {
  const { data, error } = await admin.from("hulc_connect_links").select(LINK_COLUMNS).eq("night_id", nightId).is("revoked_at", null).maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as NightLinkRow | null);
}

/**
 * Data's hulc_ensure_night_link (484), with the caller's own session: the live link for the night, created if
 * there is none; with rotate the old one is revoked and a new token minted, in one transaction. Data checks the
 * caller can run the night (42501 / P0002); a closed night and who may ROTATE are Backend's checks, made first.
 */
export async function ensureNightLink(user: Client, nightId: string, rotate: boolean): Promise<Result<NightLinkRow>> {
  const run = (rotateFlag: boolean) => {
    const args: HulcRpcs["hulc_ensure_night_link"]["args"] = { p_night_id: nightId, p_rotate: rotateFlag };
    return user.rpc("hulc_ensure_night_link", args);
  };
  let { data, error } = await run(rotate);
  // Two callers can both see no live link; the second insert hits 23505 on
  // hulc_connect_links_live_night_uidx. Re-read once via the same RPC with
  // rotate=false (never re-rotate; the session cannot select the link table).
  // A second 23505 is returned as-is and the route maps it to 500. Data is
  // also making the RPC race-safe; this stays as defence in depth (S2).
  if (error?.code === "23505") ({ data, error } = await run(false));
  if (error) return fail(error);
  const row = (Array.isArray(data) ? data[0] : data) as NightLinkRow | undefined;
  if (!row?.token) return fail({ code: "P0002", message: "not_found" });
  return ok(row);
}

/* public card header */

export type ConnectCardRow = { campus_name: string; night_name: string | null; night_date: string | null; accepting: boolean };

/** Names only. Service role (the link table is). Null for an unknown token. */
export async function readConnectCard(admin: Client, token: string): Promise<Result<ConnectCardRow | null>> {
  const { data, error } = await admin
    .from("hulc_connect_links")
    .select("revoked_at, night_id, campus:hulc_campuses(name, is_active), night:hulc_nights(title, starts_at, status, night_type:hulc_night_types(name))")
    .eq("token", token)
    .maybeSingle();
  if (error) return fail(error);
  if (!data) return ok(null);
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
  const campus = one(data.campus) as { name: string; is_active: boolean } | null;
  const night = one(data.night) as { title: string | null; starts_at: string; status: HulcNightStatus; night_type: { name: string } | { name: string }[] | null } | null;
  if (!campus) return ok(null);
  const type = one(night?.night_type ?? null);
  return ok({
    campus_name: campus.name,
    night_name: night ? night.title?.trim() || type?.name || null : null,
    night_date: night ? night.starts_at : null,
    // Same as the submit (resolveConnectLink): a link to a night whose row did not join is closed.
    accepting: !data.revoked_at && campus.is_active && (!data.night_id || (night != null && night.status !== "closed")),
  });
}

/* volunteer agreement (storage is Data's ask: hulc_confidentiality_acceptances) */

export const HULC_AGREEMENT_TABLE = "hulc_confidentiality_acceptances";

/** True when the table is not there yet (not applied): the gate must not pretend. */
export function agreementStorageMissing(error: DbError | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "PGRST200";
}

/** Own row only (RLS: a user reads their own acceptances). */
export async function readAcceptance(user: Client, userId: string, version: string): Promise<Result<boolean>> {
  const { data, error } = await user.from(HULC_AGREEMENT_TABLE).select("version").eq("user_id", userId).eq("version", version).limit(1);
  if (error) return fail(error);
  return ok((data ?? []).length > 0);
}

/** Data's hulc_current_agreement_version (484): the one place the current version lives. */
export async function currentAgreementVersion(user: Client): Promise<Result<string>> {
  const { data, error } = await user.rpc("hulc_current_agreement_version", {} satisfies HulcRpcs["hulc_current_agreement_version"]["args"]);
  if (error) return fail(error);
  const version = typeof data === "string" ? data.trim() : "";
  if (!version) return fail({ code: "P0002", message: "not_found" });
  return ok(version);
}

/** Every version this caller has accepted (for a parallel check against the current one). */
export async function listOwnAcceptedVersions(user: Client, userId: string): Promise<Result<string[]>> {
  const { data, error } = await user.from(HULC_AGREEMENT_TABLE).select("version").eq("user_id", userId);
  if (error) return fail(error);
  return ok(((data ?? []) as { version: string }[]).map((r) => r.version));
}

/**
 * Data's hulc_accept_agreement (484), with the caller's own session: records the caller's acceptance of a
 * version (idempotent, keeps the first accepted_at). Only the current version is accepted (22023 otherwise);
 * 42501 when the caller holds no live HULC role.
 */
export async function acceptAgreement(user: Client, version: string): Promise<Result<true>> {
  const args: HulcRpcs["hulc_accept_agreement"]["args"] = { p_version: version };
  const { error } = await user.rpc("hulc_accept_agreement", args);
  if (error) return fail(error);
  return ok(true);
}

/* ----------------- reconnect and held answers (Data, efef1b18) ----------------- */

/** hulc_confirm_reconnect (by request id), with the caller's session. One retry on 40001. */
export async function confirmReconnect(user: Client, requestId: string, reason: string): Promise<Result<true>> {
  const args: HulcRpcs["hulc_confirm_reconnect"]["args"] = { p_request_id: requestId, p_reason: reason };
  let { error } = await user.rpc("hulc_confirm_reconnect", args);
  if (error?.code === "40001") ({ error } = await user.rpc("hulc_confirm_reconnect", args));
  if (error) return fail(error);
  return ok(true);
}

/** hulc_attach_held_capture, with the caller's session. One retry on 40001. */
export async function attachHeldCapture(user: Client, captureId: string, reason: string): Promise<Result<true>> {
  const args: HulcRpcs["hulc_attach_held_capture"]["args"] = { p_capture_id: captureId, p_reason: reason };
  let { error } = await user.rpc("hulc_attach_held_capture", args);
  if (error?.code === "40001") ({ error } = await user.rpc("hulc_attach_held_capture", args));
  if (error) return fail(error);
  return ok(true);
}

/** hulc_night_held_captures (D4b): captain / national admin / FFSA admin of the night's campus. */
export async function listNightHeldCaptures(user: Client, nightId: string): Promise<Result<HulcNightHeldCapture[]>> {
  const { data, error } = await user.rpc("hulc_night_held_captures", { p_night_id: nightId } satisfies HulcRpcs["hulc_night_held_captures"]["args"]);
  if (error) return fail(error);
  return ok((data ?? []) as HulcNightHeldCapture[]);
}
