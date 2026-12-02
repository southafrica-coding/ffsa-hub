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
  HulcCaptureSource,
  HulcCountKind,
  HulcGapKind,
  HulcGapReason,
  HulcGuardianRelationship,
  HulcNightStatus,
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
export async function captureByKey(admin: Client, idempotencyKey: string): Promise<Result<{ person_id: string } | null>> {
  const { data, error } = await admin.from("hulc_captures").select("person_id").eq("idempotency_key", idempotencyKey).limit(1);
  if (error) return fail(error);
  const row = (data ?? [])[0] as { person_id: string } | undefined;
  return ok(row ? { person_id: row.person_id } : null);
}

export type KnownPerson = { id: string; owner_user_id: string | null; contact_id: string | null };

/** The live person holding this WhatsApp (not a shared phone, not merged). */
export async function personByWhatsapp(admin: Client, whatsappE164: string): Promise<Result<KnownPerson | null>> {
  const { data, error } = await admin
    .from("hulc_person_contacts")
    .select("person:hulc_people!inner(id, owner_user_id, contact_id, merged_into)")
    .eq("whatsapp_e164", whatsappE164)
    .eq("shared_phone", false)
    .limit(1);
  if (error) return fail(error);
  const row = (data ?? [])[0] as { person: (KnownPerson & { merged_into: string | null }) | (KnownPerson & { merged_into: string | null })[] } | undefined;
  const person = row ? (Array.isArray(row.person) ? row.person[0] : row.person) : null;
  if (!person || person.merged_into) return ok(null);
  return ok({ id: person.id, owner_user_id: person.owner_user_id, contact_id: person.contact_id });
}

/** Was this person captured on this campus since `sinceIso`? (card double-submit guard) */
export async function capturedSince(admin: Client, personId: string, campusId: string, sinceIso: string): Promise<Result<boolean>> {
  const { data, error } = await admin
    .from("hulc_captures")
    .select("id")
    .eq("person_id", personId)
    .eq("campus_id", campusId)
    .gte("created_at", sinceIso)
    .limit(1);
  if (error) return fail(error);
  return ok((data ?? []).length > 0);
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
   * Under-18s: the guardian-aware tick's wording (PROVISIONAL). Stored as
   * consent_wording with consent_given = false. Ignored when consent is set.
   */
  awarenessWording?: string | null;
  /** CRM contacts.id; always null for minors (hulc_people_minor_no_crm). */
  contactId: string | null;
  noContact: boolean;
  /** Acting user (host); null for the public card. */
  actorUserId: string | null;
  /** Set when the WhatsApp already belongs to a person: add a capture to them. */
  existingPersonId: string | null;
};

export type CaptureOutcome = { person_id: string; outcome: "created" | "matched" | "already_saved" };

/**
 * Service-role capture, in Data's order: hulc_people + hulc_person_contacts,
 * then hulc_captures (idempotency_key unique), then responses and the
 * prayer need. NOT one transaction (PostgREST): see the open request to
 * Data for a single service-role capture function. On a WhatsApp race
 * (23505 on hulc_person_contacts) the new person is removed best-effort and
 * the capture goes to the person who already holds the number.
 */
export async function capturePerson(admin: Client, input: CaptureInput): Promise<Result<CaptureOutcome>> {
  let personId = input.existingPersonId;
  let outcome: CaptureOutcome["outcome"] = personId ? "matched" : "created";

  if (!personId) {
    const person: Partial<HulcPersonRow> = {
      campus_id: input.campusId,
      inbox_scope: "campus",
      first_name: input.firstName,
      last_name: input.lastName,
      is_minor: input.isMinor,
      school_name: input.schoolName,
      no_contact: input.noContact,
      contact_id: input.isMinor ? null : input.contactId,
      first_source: input.source,
      created_by: input.actorUserId,
      updated_by: input.actorUserId,
    };
    const inserted = await admin.from("hulc_people").insert(person).select("id").single();
    if (inserted.error) return fail(inserted.error);
    personId = inserted.data.id as string;

    const hasContact = input.whatsappE164 || input.email || input.guardianName || input.guardianWhatsappE164;
    if (hasContact) {
      const contact = await admin.from("hulc_person_contacts").insert({
        person_id: personId,
        whatsapp_e164: input.isMinor ? null : input.whatsappE164,
        email: input.isMinor ? null : input.email,
        guardian_name: input.isMinor ? input.guardianName : null,
        guardian_whatsapp_e164: input.isMinor ? input.guardianWhatsappE164 : null,
        guardian_relationship: input.isMinor ? input.guardianRelationship : null,
        updated_by: input.actorUserId,
      });
      if (contact.error) {
        const orphan = personId;
        await admin.from("hulc_people").delete().eq("id", orphan).then(
          (r: { error: DbError | null }) => r.error && console.error("[hulc] orphan person cleanup failed", r.error.code ?? "error"),
          () => console.error("[hulc] orphan person cleanup threw")
        );
        if (contact.error.code !== "23505" || !input.whatsappE164) return fail(contact.error);
        const holder = await personByWhatsapp(admin, input.whatsappE164);
        if (holder.error) return fail(holder.error);
        if (!holder.data) return fail(contact.error);
        personId = holder.data.id;
        outcome = "matched";
      }
    }
  }

  const capture = await admin
    .from("hulc_captures")
    .insert({
      person_id: personId,
      night_id: input.nightId,
      campus_id: input.campusId,
      source: input.source,
      idempotency_key: input.idempotencyKey,
      consent_given: input.consent != null,
      consent_text_id: input.consent?.textId ?? null,
      consent_wording: input.consent?.wording ?? input.awarenessWording ?? null,
      captured_by: input.actorUserId,
    })
    .select("id")
    .single();
  if (capture.error) {
    if (capture.error.code === "23505") return ok({ person_id: personId!, outcome: "already_saved" });
    return fail(capture.error);
  }
  const captureId = capture.data.id as string;

  if (!input.isMinor && input.responses.length > 0) {
    const responses = await admin
      .from("hulc_person_responses")
      .insert([...new Set(input.responses)].map((response) => ({ capture_id: captureId, response })));
    if (responses.error) return fail(responses.error);
  }
  if (!input.isMinor && input.prayerNeed) {
    const prayer = await admin.from("hulc_person_private").insert({
      person_id: personId,
      capture_id: captureId,
      kind: "prayer_need",
      body: input.prayerNeed,
      created_by: input.actorUserId,
    });
    if (prayer.error) return fail(prayer.error);
  }
  return ok({ person_id: personId!, outcome });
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
    user.from("hulc_captures").select("source").eq("night_id", nightId),
  ]);
  if (counts.error) return fail(counts.error);
  if (gaps.error) return fail(gaps.error);
  if (captures.error) return fail(captures.error);
  const added: Record<HulcCaptureSource, number> = { connect_card: 0, host_added: 0, after_the_night: 0 };
  for (const row of (captures.data ?? []) as { source: HulcCaptureSource }[]) if (row.source in added) added[row.source] += 1;
  return ok({
    night: night.data as NightRow,
    counts: Object.fromEntries(((counts.data ?? []) as { kind: HulcCountKind; value: number }[]).map((r) => [r.kind, r.value])),
    gaps: (gaps.data ?? []) as GapStatusRow[],
    added,
  });
}

export async function setNightCount(user: Client, nightId: string, kind: HulcCountKind, value: number): Promise<Result<number>> {
  const args: HulcRpcs["hulc_set_count"]["args"] = { p_night_id: nightId, p_kind: kind, p_value: value };
  const { data, error } = await user.rpc("hulc_set_count", args);
  if (error) return fail(error);
  return ok(typeof data === "number" ? data : value);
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
 * hulc_owner_load with the caller's session (it checks the caller covers the
 * campus), then names for exactly those user ids from users (service role:
 * staff-only users RLS would hide them from core team).
 */
export async function listCampusTeam(user: Client, admin: Client, campusId: string): Promise<Result<TeamRow[]>> {
  const load = await user.rpc("hulc_owner_load", { p_campus_id: campusId } satisfies HulcRpcs["hulc_owner_load"]["args"]);
  if (load.error) return fail(load.error);
  const rows = (load.data ?? []) as OwnerLoadRow[];
  if (rows.length === 0) return ok([]);
  const names = await admin.from("users").select("id, display_name, first_name, last_name").in("id", rows.map((r) => r.user_id));
  if (names.error) return fail(names.error);
  const byId = new Map(
    ((names.data ?? []) as { id: string; display_name: string | null; first_name: string | null; last_name: string | null }[]).map((u) => [
      u.id,
      (u.display_name || [u.first_name, u.last_name].filter(Boolean).join(" ")).trim() || "Team member",
    ])
  );
  return ok(rows.map((row) => ({ ...row, display_name: byId.get(row.user_id) ?? "Team member" })));
}

export async function ownerName(admin: Client, userId: string): Promise<string | null> {
  try {
    const { data, error } = await admin.from("users").select("display_name, first_name").eq("id", userId).maybeSingle();
    if (error || !data) return null;
    return (data.display_name || data.first_name || "").trim() || null;
  } catch {
    return null;
  }
}

export async function assignOwner(user: Client, personId: string, ownerUserId: string | null): Promise<Result<PersonOwnerRow>> {
  const args: HulcRpcs["hulc_assign_owner"]["args"] = { p_person_id: personId, p_owner_user_id: ownerUserId };
  const { data, error } = await user.rpc("hulc_assign_owner", args);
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

export type TimelineEntry = { kind: string; from_value: string | null; to_value: string | null; created_at: string };

export async function readTimeline(user: Client, personId: string): Promise<Result<TimelineEntry[]>> {
  const { data, error } = await user
    .from("hulc_timeline")
    .select("kind, from_value, to_value, created_at")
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
  const { data, error } = await admin.from("users").select("id, email, first_name, is_active").ilike("email", ilikePattern).maybeSingle();
  if (error) return fail(error);
  return ok((data ?? null) as HubUser | null);
}
