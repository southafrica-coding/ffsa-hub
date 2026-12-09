import { randomUUID } from "node:crypto";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { loadServeFormConfig } from "@/lib/missio/serve-form-config-server";
import { defaultServeFormConfig, type ServeFormConfig } from "@/lib/missio/serve-form-config";
import { whatsAppE164 } from "@/lib/missio/whatsapp/phone";
import type { Availability, Experience } from "@/lib/missio/whatsapp/bot/copy";
import { SERVE_JOIN_WHATSAPP_CONSENT_VERSION } from "./consent";
import { TIME_OPTIONS } from "./schema";
import { isMissingServeJoinTable, isMissingServedBeforeColumn, isMissingWhatsAppServeColumns } from "./errors";
import { PCO_MATCH_ENABLED, SERVE_PCO_INVITE_ENABLED } from "./flags";
import { splitName } from "./labels";
import { mapWhatsAppServeTeams, type WhatsAppTeamPick } from "./map-teams";
import { inviteDecision, matchAllPeople, type PcoSearchPort } from "./match-pco";
import { livePcoSearchPort } from "./pco-client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

async function insertServePeople(db: Client, rows: Array<Record<string, unknown>>): Promise<{ code?: string; message?: string } | null> {
  const { error } = await db.from("missio_serve_people").insert(rows);
  if (!error) return null;
  if (!isMissingServedBeforeColumn(error)) return error;
  const stripped = rows.map((row) => {
    const rest = { ...row };
    delete rest.served_before;
    return rest;
  });
  const retry = await db.from("missio_serve_people").insert(stripped);
  return retry.error;
}

type Fail = { ok: false; status: number; code: "unapplied" | "unavailable" | "invalid_input" | "preview_writes_disabled"; error: string };
type Ok<T> = { ok: true; body: T };

function fail(status: number, code: Fail["code"], error: string): Fail {
  return { ok: false, status, code, error };
}

function log(message: string) {
  console.error(`[missio-serve-join] ${message}`);
}

export type WhatsAppServeInput = {
  orgId: string;
  threadId: string;
  sessionId: string;
  e164: string;
  contactId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  emailSkipped?: boolean;
  teams: WhatsAppTeamPick[];
  availability: Availability | null;
  experience: Experience | null;
  timeIds?: string[];
  inHouseChurch?: boolean | null;
  houseId?: string | null;
  campus?: "potch" | "jhb" | null;
  dataConsent?: boolean;
  whatsappOptIn?: boolean;
  photoConsent?: boolean;
  note?: string | null;
  now?: Date;
  matchEnabled?: boolean;
  pco?: PcoSearchPort;
  inviteEnabled?: boolean;
};

export type WhatsAppServeResult = { id: string; created: boolean };

type ContactDetails = { id: string; firstName: string | null; lastName: string | null; email: string | null };

async function loadContact(db: Client, id: string): Promise<ContactDetails | null> {
  const { data, error } = await db
    .from("contacts")
    .select("id, first_name, preferred_name, last_name, email")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as {
    id: string;
    first_name?: string | null;
    preferred_name?: string | null;
    last_name?: string | null;
    email?: string | null;
  };
  return {
    id: row.id,
    firstName: row.preferred_name?.trim() || row.first_name?.trim() || null,
    lastName: row.last_name?.trim() || null,
    email: row.email?.trim() || null,
  };
}

/** A unique Missio person for this org and phone, or null when none or more than one. */
export async function uniqueMissioContactByPhone(db: Client, orgId: string, e164: string): Promise<ContactDetails | null> {
  const phone = whatsAppE164(e164);
  if (!phone) return null;
  const phones = await db.from("contact_phones").select("contact_id").eq("phone_normalized", phone).limit(20);
  if (phones.error) {
    log("whatsapp contact phone lookup failed");
    return null;
  }
  const ids = [...new Set(((phones.data ?? []) as Array<{ contact_id: string }>).map((row) => row.contact_id))];
  if (ids.length === 0) return null;
  const members = await db.from("org_people").select("contact_id").eq("org_id", orgId).in("contact_id", ids);
  if (members.error) {
    log("whatsapp contact org lookup failed");
    return null;
  }
  const inOrg = [...new Set(((members.data ?? []) as Array<{ contact_id: string }>).map((row) => row.contact_id))];
  if (inOrg.length !== 1) return null;
  return loadContact(db, inOrg[0]);
}

function resolveNames(input: WhatsAppServeInput, contact: ContactDetails | null): { first: string; last: string | null } | null {
  let first = input.firstName?.trim() || contact?.firstName || "";
  let last = input.lastName?.trim() || contact?.lastName || "";
  if (first && !input.lastName && !contact?.lastName && first.includes(" ")) {
    const split = splitName(first);
    first = split.firstName;
    last = split.lastName ?? "";
  }
  first = first.slice(0, 80);
  last = last.slice(0, 80);
  if (!first) return null;
  return { first, last: last || null };
}

async function existingBySession(db: Client, sessionId: string): Promise<{ id: string } | null | "unapplied"> {
  const { data, error } = await db
    .from("missio_serve_submissions")
    .select("id")
    .eq("session_id", sessionId)
    .maybeSingle();
  if (error) {
    // 429 not applied: do not insert a fallback row without session_id
    // (a later note or retry would create duplicates). Soft-fail instead.
    if (isMissingWhatsAppServeColumns(error) || isMissingServeJoinTable(error)) return "unapplied";
    log("whatsapp serve session lookup failed");
    return null;
  }
  return data ? { id: String((data as { id: string }).id) } : null;
}

async function patchNote(db: Client, id: string, note: string): Promise<void> {
  const { error } = await db
    .from("missio_serve_submissions")
    .update({ note, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) log("whatsapp serve note update failed");
}

/**
 * Write a completed WhatsApp serve flow into the Volunteers tables.
 * Idempotent on session_id. Does not create a contact. Soft-fails when
 * migration 429 is not applied so the chat can still finish (interest
 * and the leader notice are still saved; nothing is written to Volunteers).
 */
export async function submitWhatsAppServe(db: Client, input: WhatsAppServeInput): Promise<Ok<WhatsAppServeResult> | Fail> {
  if (previewWritesDisabled()) {
    return fail(403, "preview_writes_disabled", "This preview cannot save a sign-up.");
  }
  const phone = whatsAppE164(input.e164);
  if (!phone) return fail(400, "invalid_input", "A valid WhatsApp number is required.");
  if (!input.sessionId || !input.threadId || !input.orgId) {
    return fail(400, "invalid_input", "The WhatsApp session is missing.");
  }
  if (!input.availability || !input.experience) {
    return fail(400, "invalid_input", "Availability and experience are required.");
  }

  const existing = await existingBySession(db, input.sessionId);
  if (existing === "unapplied") {
    return fail(503, "unapplied", "Volunteers cannot store a WhatsApp sign-up until migration 429 is applied.");
  }
  const note = input.note?.trim().slice(0, 1000) || null;
  if (existing) {
    if (note) await patchNote(db, existing.id, note);
    return { ok: true, body: { id: existing.id, created: false } };
  }

  if (input.dataConsent !== true || input.whatsappOptIn !== true) {
    return fail(400, "invalid_input", "Please agree so we can keep these details to arrange serving.");
  }

  const loaded = await loadServeFormConfig(db, input.orgId);
  const config: ServeFormConfig = loaded.ok ? loaded.body.config : defaultServeFormConfig();
  const mapped = mapWhatsAppServeTeams(input.teams, config);
  if (mapped.teamIds.length === 0 && !mapped.teamOther) {
    return fail(400, "invalid_input", "Choose a team.");
  }

  let contact: ContactDetails | null = null;
  if (input.contactId) contact = await loadContact(db, input.contactId);
  if (!contact) contact = await uniqueMissioContactByPhone(db, input.orgId, phone);

  const names = resolveNames(input, contact);
  if (!names) return fail(400, "invalid_input", "A first name is required.");
  const email = input.emailSkipped ? null : (input.email?.trim() || contact?.email || null);
  const timeIds = (input.timeIds ?? []).filter((id) => (TIME_OPTIONS as readonly string[]).includes(id));
  const inHouseChurch = input.inHouseChurch ?? null;
  const houseId = inHouseChurch ? input.houseId ?? null : null;
  const campus = input.campus ?? null;
  const dataConsent = input.dataConsent === true;
  const whatsappOptIn = input.whatsappOptIn === true;

  const now = input.now ?? new Date();
  const matchEnabled = input.matchEnabled ?? PCO_MATCH_ENABLED;
  const port = input.pco ?? (matchEnabled ? livePcoSearchPort() : null);
  const person = {
    role: "submitter" as const,
    kind: "adult" as const,
    firstName: names.first,
    lastName: names.last ?? undefined,
    phone,
    email: email ?? undefined,
    teamIds: mapped.teamIds,
  };
  const matches = await matchAllPeople([person], port ?? { searchByEmail: async () => [], searchByPhoneE164: async () => [] }, Boolean(matchEnabled && port));
  const match = matches[0] ?? { status: "skipped" as const, person: null };
  const inviteEnabled = input.inviteEnabled ?? SERVE_PCO_INVITE_ENABLED;

  const submissionId = randomUUID();
  const submissionRow: Record<string, unknown> = {
    id: submissionId,
    org_id: input.orgId,
    token_id: null,
    source: "whatsapp",
    status: "new",
    submitter_first: names.first,
    submitter_last: names.last,
    submitter_phone: phone,
    submitter_email: email,
    time_ids: timeIds,
    availability: input.availability,
    experience: input.experience,
    in_house_church: inHouseChurch,
    house_id: houseId,
    campus: campus,
    note,
    photo_consent: Boolean(input.photoConsent),
    whatsapp_opt_in: whatsappOptIn,
    data_consent: dataConsent,
    guardian_consent: false,
    consent_version: SERVE_JOIN_WHATSAPP_CONSENT_VERSION,
    consent_at: now.toISOString(),
    thread_id: input.threadId,
    session_id: input.sessionId,
    contact_id: contact?.id ?? null,
  };
  const { error: submitError } = await db.from("missio_serve_submissions").insert(submissionRow);
  if (submitError) {
    if (isMissingWhatsAppServeColumns(submitError) || isMissingServeJoinTable(submitError)) {
      return fail(503, "unapplied", "Volunteers cannot store a WhatsApp sign-up until migration 429 is applied.");
    }
    // Unique race: another delivery already wrote this session.
    if (submitError.code === "23505") {
      const again = await existingBySession(db, input.sessionId);
      if (again && again !== "unapplied") {
        if (note) await patchNote(db, again.id, note);
        return { ok: true, body: { id: again.id, created: false } };
      }
    }
    log("whatsapp serve submission insert failed");
    return fail(503, "unavailable", "Missio couldn't save this just now.");
  }

  const peopleError = await insertServePeople(db, [
    {
      id: randomUUID(),
      submission_id: submissionId,
      sort_order: 0,
      role: "submitter",
      kind: "adult",
      age_band: null,
      first_name: names.first,
      last_name: names.last,
      phone,
      email,
      team_ids: mapped.teamIds,
      team_other: mapped.teamOther,
      pco_status: match.status,
      pco_person_id: match.person?.id ?? null,
      pco_person_name: match.person?.name ?? null,
      invite_decision: inviteDecision({ match, inviteEnabled }),
    },
  ]);
  if (peopleError) {
    log("whatsapp serve people insert failed");
    await db.from("missio_serve_submissions").delete().eq("id", submissionId);
    if (isMissingWhatsAppServeColumns(peopleError) || isMissingServeJoinTable(peopleError) || isMissingServedBeforeColumn(peopleError)) {
      return fail(503, "unapplied", "Volunteers cannot store a WhatsApp sign-up until migration 429 is applied.");
    }
    return fail(503, "unavailable", "Missio couldn't save this just now.");
  }

  return { ok: true, body: { id: submissionId, created: true } };
}

export type WhatsAppServeProfile = {
  contactId: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  inHouseChurch: boolean | null;
  houseId: string | null;
  campus: "potch" | "jhb" | null;
};

/**
 * Prefill for the in-chat serve questions. Uses an already-linked thread
 * contact, or a unique phone match. House and campus are filled only when
 * the person has one clear placement. Never creates a contact.
 */
export async function loadWhatsAppServeProfile(
  db: Client,
  input: { orgId: string; e164: string; contactId?: string | null },
): Promise<WhatsAppServeProfile> {
  const empty: WhatsAppServeProfile = {
    contactId: null,
    firstName: null,
    lastName: null,
    email: null,
    inHouseChurch: null,
    houseId: null,
    campus: null,
  };
  let contact: ContactDetails | null = null;
  if (input.contactId) contact = await loadContact(db, input.contactId);
  if (!contact) contact = await uniqueMissioContactByPhone(db, input.orgId, input.e164);
  if (!contact) return empty;

  let campus: "potch" | "jhb" | null = null;
  const person = await db
    .from("org_people")
    .select("campus")
    .eq("org_id", input.orgId)
    .eq("contact_id", contact.id)
    .maybeSingle();
  const rawCampus = (person.data as { campus?: string | null } | null)?.campus;
  if (rawCampus === "potch" || rawCampus === "jhb") campus = rawCampus;

  let inHouseChurch: boolean | null = null;
  let houseId: string | null = null;
  const members = await db
    .from("house_church_members")
    .select("house_church_id")
    .eq("contact_id", contact.id)
    .is("ended_at", null)
    .limit(8);
  if (!members.error) {
    const ids = [...new Set(((members.data ?? []) as Array<{ house_church_id: string }>).map((row) => row.house_church_id))];
    if (ids.length === 0) {
      inHouseChurch = campus ? false : null;
    } else {
      const houses = await db
        .from("house_churches")
        .select("id")
        .eq("org_id", input.orgId)
        .in("id", ids);
      if (!houses.error) {
        const inOrg = [...new Set(((houses.data ?? []) as Array<{ id: string }>).map((row) => row.id))];
        if (inOrg.length === 1) {
          inHouseChurch = true;
          houseId = inOrg[0];
        } else if (inOrg.length === 0) {
          // Memberships exist, but none in this org. Do not prefill another org's house.
          inHouseChurch = campus ? false : null;
        }
      }
    }
  }

  return {
    contactId: contact.id,
    firstName: contact.firstName,
    lastName: contact.lastName,
    email: contact.email,
    inHouseChurch,
    houseId,
    campus,
  };
}
