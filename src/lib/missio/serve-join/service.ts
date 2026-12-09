import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { MISSIO_SLUG } from "@/lib/missio/access";
import { loadServeFormConfig } from "@/lib/missio/serve-form-config-server";
import {
  defaultServeFormConfig,
  serveFormTeamLabel,
  visibleServeTeams,
  type ServeFormConfig,
} from "@/lib/missio/serve-form-config";
import { whatsAppE164 } from "@/lib/missio/whatsapp/phone";
import { SERVE_JOIN_CONSENT_VERSION } from "./consent";
import { JOIN_HONEYPOT_NAME, JOIN_MIN_FILL_MS, JOIN_TOKEN_TTL_MS } from "./constants";
import { isMissingServeJoinTable, isMissingServedBeforeColumn, isMissingWhatsAppServeColumns, OPENING_SOON_BOARD_MESSAGE, OPENING_SOON_FORM_MESSAGE } from "./errors";
import { PCO_MATCH_ENABLED, SERVE_PCO_INVITE_ENABLED } from "./flags";
import { houseChurchLabel, CAMPUS_LABEL, displayName, splitName } from "./labels";
import { inviteDecision, matchAllPeople, type PcoSearchPort } from "./match-pco";
import { confirmationPco } from "./pco-copy";
import { parseServedBefore, servedBeforeForStore, teamLabelWithServedBefore } from "./served-before";

import { livePcoSearchPort } from "./pco-client";
import {
  AVAILABILITY_LABELS,
  EXPERIENCE_LABELS,
  ROLE_LABELS,
  TIME_LABELS,
  joinSubmitSchemaFor,
  type JoinSubmitInput,
} from "./schema";
import {
  hashJoinToken,
  issuedJoinToken,
  joinTokenSecret,
  JOIN_TOKEN_PATTERN,
  personalJoinUrl,
  verifyJoinToken,
} from "./token";
import type {
  ConfirmationPerson,
  ConfirmationView,
  JoinTokenRow,
  ServeHouseOption,
  ServeJoinFormView,
  SignupStatus,
  SignupView,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

type Fail = { ok: false; status: number; code: string; error: string };
type Ok<T> = { ok: true; body: T };

function fail(status: number, code: string, error: string): Fail {
  return { ok: false, status, code, error };
}

function openingSoon(kind: "form" | "board" = "form"): Fail {
  return fail(503, "opening_soon", kind === "board" ? OPENING_SOON_BOARD_MESSAGE : OPENING_SOON_FORM_MESSAGE);
}

function storedPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  return whatsAppE164(value) ?? value;
}

function log(message: string) {
  console.error(`[missio-serve-join] ${message}`);
}

export function adminClient(): Client {
  return createAdminClient();
}

export async function missioOrgId(db: Client): Promise<string | null> {
  const { data, error } = await db.from("organisations").select("id").eq("slug", MISSIO_SLUG).maybeSingle();
  if (error || !data) return null;
  return String((data as { id: string }).id);
}

export async function listHouses(db: Client, orgId: string): Promise<ServeHouseOption[]> {
  const { data, error } = await db
    .from("house_churches")
    .select("id, number, name, campus")
    .eq("org_id", orgId)
    .order("campus")
    .order("number");
  if (error) {
    log("house_churches read failed");
    return [];
  }
  return ((data ?? []) as Array<{ id: string; number: number; name: string | null; campus: "potch" | "jhb" }>).map(
    (house) => ({ ...house, label: houseChurchLabel(house) })
  );
}

export async function loadFormOptions(
  db: Client
): Promise<
  Ok<{
    title: string;
    intro: string;
    questions: ServeFormConfig["questions"];
    teams: ReturnType<typeof visibleServeTeams>;
    houses: ServeHouseOption[];
    config: ServeFormConfig;
  }> | Fail
> {
  const orgId = await missioOrgId(db);
  if (!orgId) return fail(503, "unavailable", "Missio didn't load this form.");
  const { error } = await db.from("missio_serve_submissions").select("id").limit(1);
  if (isMissingServeJoinTable(error)) return openingSoon("form");
  const loaded = await loadServeFormConfig(db, orgId);
  const config = loaded.ok ? loaded.body.config : defaultServeFormConfig();
  const houses = await listHouses(db, orgId);
  return {
    ok: true,
    body: {
      title: config.title,
      intro: config.intro,
      questions: config.questions,
      teams: visibleServeTeams(config),
      houses,
      config,
    },
  };
}

export async function issueJoinLink(
  db: Client,
  input: { orgId: string; threadId: string; e164: string; name: string; origin: string; now?: Date }
): Promise<string | null> {
  const phone = whatsAppE164(input.e164);
  if (!phone) return null;
  let secret: string;
  try {
    secret = joinTokenSecret();
  } catch {
    log("join token secret is not set");
    return null;
  }
  const now = input.now ?? new Date();
  const existing = await db
    .from("missio_serve_join_tokens")
    .select("id, org_id, token_hash, nonce, phone_e164, prefill_name, thread_id, expires_at, used_at")
    .eq("thread_id", input.threadId)
    .is("used_at", null)
    .gt("expires_at", now.toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing.error) {
    log("token lookup failed");
    return null;
  }
  if (existing.data) {
    const row = existing.data as JoinTokenRow;
    const raw = issuedJoinToken({ secret, tokenId: row.id, e164: row.phone_e164, nonce: row.nonce }).raw;
    return personalJoinUrl(input.origin, raw);
  }

  const tokenId = randomUUID();
  const issued = issuedJoinToken({ secret, tokenId, e164: phone });
  const { error } = await db.from("missio_serve_join_tokens").insert({
    id: tokenId,
    org_id: input.orgId,
    token_hash: issued.token_hash,
    nonce: issued.nonce,
    phone_e164: phone,
    prefill_name: input.name.trim().slice(0, 80),
    thread_id: input.threadId,
    expires_at: new Date(now.getTime() + JOIN_TOKEN_TTL_MS).toISOString(),
  });
  if (error) {
    log("token insert failed");
    return null;
  }
  return personalJoinUrl(input.origin, issued.raw);
}

export async function loadJoinForm(
  db: Client,
  raw: string | null,
  now: Date = new Date()
): Promise<Ok<ServeJoinFormView> | Fail> {
  const options = await loadFormOptions(db);
  if (!options.ok) return options;
  if (!raw) {
    return {
      ok: true,
      body: {
        title: options.body.title,
        intro: options.body.intro,
        questions: options.body.questions,
        teams: options.body.teams,
        houses: options.body.houses,
        prefill: {},
        tokenPresent: false,
      },
    };
  }
  const token = await lookupToken(db, raw, now);
  if (!token.ok) return token;
  const name = splitName(token.body.prefill_name ?? "");
  return {
    ok: true,
    body: {
      title: options.body.title,
      intro: options.body.intro,
      questions: options.body.questions,
      teams: options.body.teams,
      houses: options.body.houses,
      prefill: {
        firstName: name.firstName || undefined,
        lastName: name.lastName,
        phone: token.body.phone_e164,
        phoneLocked: true,
      },
      tokenPresent: true,
    },
  };
}

async function lookupToken(db: Client, raw: string, now: Date): Promise<Ok<JoinTokenRow> | Fail> {
  if (!JOIN_TOKEN_PATTERN.test(raw)) return fail(404, "invalid_token", "This link doesn't work.");
  const tokenHash = hashJoinToken(raw);
  const { data, error } = await db
    .from("missio_serve_join_tokens")
    .select("id, org_id, token_hash, nonce, phone_e164, prefill_name, thread_id, expires_at, used_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (error) {
    log("token lookup failed");
    if (isMissingServeJoinTable(error)) return openingSoon("form");
    return fail(503, "unavailable", "Missio didn't load this form.");
  }
  const row = data as JoinTokenRow | null;
  if (!row || !verifyJoinToken(raw, row.token_hash)) return fail(404, "invalid_token", "This link doesn't work.");
  if (row.used_at) return fail(409, "used", "This link was already used.");
  if (Date.parse(row.expires_at) <= now.getTime()) return fail(410, "expired", "This link has expired.");
  return { ok: true, body: row };
}

export function honeypotFilled(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const value = (body as Record<string, unknown>)[JOIN_HONEYPOT_NAME];
  return typeof value === "string" && value.trim().length > 0;
}

export function fillTooFast(startedAt: number | undefined, now: Date): boolean {
  if (!startedAt) return true;
  const elapsed = now.getTime() - startedAt;
  return elapsed < JOIN_MIN_FILL_MS || elapsed > 24 * 60 * 60 * 1000;
}

export type SubmitArgs = {
  raw: string | null;
  body: unknown;
  now?: Date;
  origin?: string;
  pco?: PcoSearchPort | null;
  matchEnabled?: boolean;
  inviteEnabled?: boolean;
};

export async function submitJoin(db: Client, args: SubmitArgs): Promise<Ok<ConfirmationView> | Fail> {
  if (previewWritesDisabled()) {
    return fail(403, "preview_writes_disabled", "This preview cannot save a sign-up.");
  }
  const now = args.now ?? new Date();
  if (honeypotFilled(args.body)) {
    return { ok: true, body: { id: "ignored", people: [] } };
  }

  const orgId = await missioOrgId(db);
  if (!orgId) return fail(503, "unavailable", "Missio couldn't save this just now.");
  const loaded = await loadServeFormConfig(db, orgId);
  const config = loaded.ok ? loaded.body.config : defaultServeFormConfig();
  const parsed = joinSubmitSchemaFor({
    knownTeamIds: new Set(visibleServeTeams(config).map((team) => team.id)),
    questions: config.questions,
  }).safeParse(args.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(400, "invalid_input", issue?.message ?? "Check the fields and try again.");
  }
  if (fillTooFast(parsed.data.startedAt, now)) {
    return fail(400, "too_fast", "Take a moment to fill the form, then send it again.");
  }
  const houses = await listHouses(db, orgId);

  let token: JoinTokenRow | null = null;
  if (args.raw) {
    const found = await lookupToken(db, args.raw, now);
    if (!found.ok) return found;
    token = found.body;
  }

  const input = parsed.data;
  const house = resolveHouseAndCampus(houses, input);
  if (!house.ok) return house;

  const submitter = input.people.find((person) => person.role === "submitter");
  if (!submitter?.phone || !submitter.email) {
    return fail(400, "invalid_input", "Your phone and email are required.");
  }
  if (token && whatsAppE164(submitter.phone) !== token.phone_e164 && whatsAppE164(submitter.phone) !== whatsAppE164(token.phone_e164)) {
    // Token prefill phone is authoritative when present.
    submitter.phone = token.phone_e164;
  }

  const mockMatch = args.pco ? false : pcoMatchMockEnabled();
  const matchEnabled = args.matchEnabled ?? (mockMatch || PCO_MATCH_ENABLED);
  const port = args.pco ?? (mockMatch ? mockPcoPort() : matchEnabled ? livePcoSearchPort() : null);
  const matches = await matchAllPeople(input.people, port ?? emptyPcoPort(), matchEnabled && Boolean(port));
  const inviteEnabled = args.inviteEnabled ?? SERVE_PCO_INVITE_ENABLED;

  if (token) {
    const claimedAt = now.toISOString();
    const { data: claimed, error: claimError } = await db
      .from("missio_serve_join_tokens")
      .update({ used_at: claimedAt })
      .eq("id", token.id)
      .is("used_at", null)
      .select("id")
      .maybeSingle();
    if (claimError) {
      log("token claim failed");
      if (isMissingServeJoinTable(claimError)) return openingSoon("form");
      return fail(503, "unavailable", "Missio couldn't save this just now.");
    }
    if (!claimed) return fail(409, "used", "This link was already used.");
  }

  const submissionId = randomUUID();
  const source = token?.thread_id ? "whatsapp" : token ? "token" : "open";
  const hasChild = input.people.some((person) => person.kind === "child");
  const submissionRow: Record<string, unknown> = {
    id: submissionId,
    org_id: orgId,
    token_id: token?.id ?? null,
    thread_id: token?.thread_id ?? null,
    source,
    status: "new",
    submitter_first: submitter.firstName,
    submitter_last: submitter.lastName ?? null,
    submitter_phone: storedPhone(submitter.phone) ?? submitter.phone,
    submitter_email: submitter.email,
    time_ids: input.timeIds ?? [],
    availability: input.availability ?? null,
    experience: input.experience ?? null,
    in_house_church: input.inHouseChurch ?? null,
    house_id: house.body.houseId ?? null,
    campus: house.body.campus ?? null,
    note: input.note ?? null,
    photo_consent: input.photoConsent,
    whatsapp_opt_in: input.whatsappOptIn,
    data_consent: input.dataConsent,
    guardian_consent: hasChild ? input.guardianConsent : false,
    consent_version: SERVE_JOIN_CONSENT_VERSION,
    consent_at: now.toISOString(),
  };
  let { error: submitError } = await db.from("missio_serve_submissions").insert(submissionRow);
  if (submitError && isMissingWhatsAppServeColumns(submitError)) {
    const fallback = { ...submissionRow };
    delete fallback.thread_id;
    const retry = await db.from("missio_serve_submissions").insert(fallback);
    submitError = retry.error;
  }
  if (submitError) {
    log("submission insert failed");
    if (token) await releaseTokenClaim(db, token.id);
    if (isMissingServeJoinTable(submitError)) return openingSoon("form");
    return fail(503, "unavailable", "Missio couldn't save this just now.");
  }

  const peopleRows = input.people.map((person, index) => {
    const match = matches[index];
    return {
      id: randomUUID(),
      submission_id: submissionId,
      sort_order: index,
      role: person.role,
      kind: person.kind,
      age_band: person.ageBand ?? null,
      first_name: person.firstName,
      last_name: person.lastName ?? null,
      phone: storedPhone(person.phone ?? null),
      email: person.email ?? null,
      team_ids: person.teamIds,
      team_other: null,
      pco_status: match.status,
      pco_person_id: match.person?.id ?? null,
      pco_person_name: match.person?.name ?? null,
      invite_decision: inviteDecision({ match, inviteEnabled }),
      served_before: servedBeforeForStore(person.teamIds, person.servedBefore),
    };
  });
  const peopleError = await insertServePeople(db, peopleRows);
  if (peopleError) {
    log("people insert failed");
    await db.from("missio_serve_submissions").delete().eq("id", submissionId);
    if (token) await releaseTokenClaim(db, token.id);
    if (isMissingServeJoinTable(peopleError)) return openingSoon("form");
    return fail(503, "unavailable", "Missio couldn't save this just now.");
  }

  const people: ConfirmationPerson[] = input.people.map((person, index) => ({
    name: displayName(person.firstName, person.lastName),
    roleLabel: ROLE_LABELS[person.role],
    kind: person.kind,
    ageBand: person.ageBand,
    teams: person.teamIds.map((id) =>
      teamLabelWithServedBefore(id, person.servedBefore, serveFormTeamLabel(config, id))
    ),
    pco: confirmationPco(matches[index]),
  }));

  return { ok: true, body: { id: submissionId, people } };
}

function emptyPcoPort(): PcoSearchPort {
  return {
    searchByEmail: async () => [],
    searchByPhoneE164: async () => [],
  };
}

/**
 * Local-only mock. Never calls Planning Center. On when PCO_MATCH_MOCK=1
 * in a non-production environment. NODE_ENV=production or VERCEL_ENV=production
 * always wins, so fake matches cannot be saved in prod even if the env var is set.
 * Emails whose local part starts with "found" (or the well-known test name
 * "thandi") return a single hit; every other search is empty.
 */
export function pcoMatchMockEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV === "production" || env.VERCEL_ENV === "production") return false;
  const flag = env.PCO_MATCH_MOCK?.trim().toLowerCase();
  return flag === "1" || flag === "true";
}

function mockEmailMatches(email: string): boolean {
  const local = email.trim().toLowerCase().split("@")[0] ?? "";
  return local === "thandi" || local.startsWith("thandi.") || local.startsWith("found");
}

function mockPcoPort(): PcoSearchPort {
  return {
    async searchByEmail(email: string) {
      if (!mockEmailMatches(email)) return [];
      return [{ id: "pco-mock-1", name: "Thandi Molefe", emails: [email], phonesE164: [] }];
    },
    async searchByPhoneE164() {
      return [];
    },
  };
}

function resolveHouseAndCampus(
  houses: ServeHouseOption[],
  input: JoinSubmitInput
): Ok<{ houseId?: string; campus?: "potch" | "jhb" }> | Fail {
  if (input.inHouseChurch == null) {
    return { ok: true, body: {} };
  }
  if (input.inHouseChurch) {
    const house = houses.find((row) => row.id === input.houseId);
    if (!house) return fail(400, "invalid_input", "Choose a house church.");
    return { ok: true, body: { houseId: house.id, campus: house.campus } };
  }
  if (input.campus !== "potch" && input.campus !== "jhb") {
    return { ok: true, body: {} };
  }
  return { ok: true, body: { campus: input.campus } };
}

export async function listSignups(db: Client, orgId: string): Promise<Ok<SignupView[]> | Fail> {
  const { data, error } = await db
    .from("missio_serve_submissions")
    .select(
      "id, org_id, source, status, submitter_first, submitter_last, submitter_phone, submitter_email, time_ids, availability, experience, in_house_church, house_id, campus, note, created_at, thread_id, contact_id"
    )
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(100);
  let listError = error;
  let listData = data;
  if (listError && isMissingWhatsAppServeColumns(listError)) {
    const retry = await db
      .from("missio_serve_submissions")
      .select(
        "id, org_id, source, status, submitter_first, submitter_last, submitter_phone, submitter_email, time_ids, availability, experience, in_house_church, house_id, campus, note, created_at"
      )
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(100);
    listError = retry.error;
    listData = retry.data;
  }
  if (listError) {
    log("signups list failed");
    if (isMissingServeJoinTable(listError)) return openingSoon("board");
    return fail(503, "unavailable", "Sign-ups didn't load.");
  }
  const submissions = (listData ?? []) as SubmissionRow[];
  if (submissions.length === 0) return { ok: true, body: [] };
  const ids = submissions.map((row) => row.id);
  let people = await db
    .from("missio_serve_people")
    .select(
      "id, submission_id, sort_order, role, kind, age_band, first_name, last_name, phone, email, team_ids, team_other, pco_status, pco_person_id, pco_person_name, invite_decision, served_before"
    )
    .in("submission_id", ids)
    .order("sort_order");
  if (people.error && isMissingServedBeforeColumn(people.error)) {
    people = await db
      .from("missio_serve_people")
      .select(
        "id, submission_id, sort_order, role, kind, age_band, first_name, last_name, phone, email, team_ids, team_other, pco_status, pco_person_id, pco_person_name, invite_decision"
      )
      .in("submission_id", ids)
      .order("sort_order");
  }
  if (people.error) {
    log("signup people list failed");
    if (isMissingServeJoinTable(people.error)) return openingSoon("board");
    return fail(503, "unavailable", "Sign-ups didn't load.");
  }
  const houses = await listHouses(db, orgId);
  const houseById = new Map(houses.map((house) => [house.id, house]));
  const loaded = await loadServeFormConfig(db, orgId);
  const config = loaded.ok ? loaded.body.config : defaultServeFormConfig();
  const peopleBySubmission = new Map<string, PersonRow[]>();
  for (const row of (people.data ?? []) as PersonRow[]) {
    const list = peopleBySubmission.get(row.submission_id) ?? [];
    list.push(row);
    peopleBySubmission.set(row.submission_id, list);
  }
  return {
    ok: true,
    body: submissions.map((row) => toSignupView(row, peopleBySubmission.get(row.id) ?? [], houseById, config)),
  };
}

export async function updateSignupStatus(
  db: Client,
  orgId: string,
  id: string,
  status: SignupStatus
): Promise<Ok<{ id: string; status: SignupStatus }> | Fail> {
  if (!["new", "reviewed", "invited", "closed"].includes(status)) {
    return fail(400, "invalid_input", "Unknown status.");
  }
  const { data, error } = await db
    .from("missio_serve_submissions")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId)
    .select("id, status")
    .maybeSingle();
  if (error) {
    log("signup status update failed");
    return fail(503, "unavailable", "Couldn't update that sign-up.");
  }
  if (!data) return fail(404, "not_found", "That sign-up isn't here.");
  return { ok: true, body: { id: String(data.id), status: data.status as SignupStatus } };
}

type SubmissionRow = {
  id: string;
  source: SignupView["source"];
  status: SignupStatus;
  submitter_first: string;
  submitter_last: string | null;
  submitter_phone: string;
  submitter_email: string | null;
  time_ids: string[];
  availability: keyof typeof AVAILABILITY_LABELS | null;
  experience: keyof typeof EXPERIENCE_LABELS | null;
  house_id: string | null;
  campus: "potch" | "jhb" | null;
  note: string | null;
  created_at: string;
  thread_id?: string | null;
};

type PersonRow = {
  id: string;
  submission_id: string;
  sort_order: number;
  role: SignupView["people"][number]["role"];
  kind: SignupView["people"][number]["kind"];
  age_band: SignupView["people"][number]["ageBand"];
  first_name: string;
  last_name: string | null;
  phone: string | null;
  email: string | null;
  team_ids: string[];
  team_other: string | null;
  pco_status: SignupView["people"][number]["pcoStatus"];
  pco_person_id: string | null;
  pco_person_name: string | null;
  invite_decision: SignupView["people"][number]["inviteDecision"];
  served_before?: unknown;
};

function toSignupView(
  row: SubmissionRow,
  people: PersonRow[],
  houseById: Map<string, ServeHouseOption>,
  config: ServeFormConfig
): SignupView {
  const house = row.house_id ? houseById.get(row.house_id) : undefined;
  return {
    id: row.id,
    createdAt: row.created_at,
    status: row.status,
    source: row.source,
    submitterName: displayName(row.submitter_first, row.submitter_last),
    submitterPhone: row.submitter_phone,
    submitterEmail: row.submitter_email ?? null,
    threadId: row.thread_id ?? null,
    timeLabels: (row.time_ids ?? []).map((id) => TIME_LABELS[id as keyof typeof TIME_LABELS] ?? id),
    availabilityLabel: row.availability ? AVAILABILITY_LABELS[row.availability] : null,
    experienceLabel: row.experience ? EXPERIENCE_LABELS[row.experience] : null,
    houseLabel: house?.label ?? null,
    campusLabel: row.campus ? CAMPUS_LABEL[row.campus] : house ? CAMPUS_LABEL[house.campus] : null,
    note: row.note,
    people: people.map((person) => ({
      id: person.id,
      role: person.role,
      kind: person.kind,
      ageBand: person.age_band,
      name: displayName(person.first_name, person.last_name),
      phone: person.phone,
      email: person.email,
      teamIds: person.team_ids,
      teams: person.team_ids.map((id) =>
        teamLabelWithServedBefore(id, parseServedBefore(person.served_before), serveFormTeamLabel(config, id))
      ),
      pcoStatus: person.pco_status,
      pcoPersonId: person.pco_person_id,
      pcoPersonName: person.pco_person_name,
      inviteDecision: person.invite_decision,
    })),
  };
}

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

export async function lookupTokenByRaw(db: Client, raw: string, now: Date = new Date()): Promise<Ok<JoinTokenRow> | Fail> {
  return lookupToken(db, raw, now);
}

async function releaseTokenClaim(db: Client, tokenId: string): Promise<void> {
  const { error } = await db
    .from("missio_serve_join_tokens")
    .update({ used_at: null })
    .eq("id", tokenId);
  if (error) log("token claim release failed");
}

export { submitWhatsAppServe, uniqueMissioContactByPhone, loadWhatsAppServeProfile } from "./whatsapp-serve";
export type { WhatsAppServeInput, WhatsAppServeResult } from "./whatsapp-serve";
