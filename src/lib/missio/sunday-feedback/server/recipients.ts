import "server-only";
import { whatsAppE164 } from "@/lib/missio/whatsapp/phone";
import { cleanTeamName } from "./team-name";
import {
  PCO_PEOPLE,
  PCO_SERVICES,
  matchPcoTeamConfigs,
  pcoGet,
  pcoGetAll,
  realClock,
  relId,
  sharedLimiter,
  str,
  type ListBody,
  type PcoServicesDeps,
  type PcoSundaysConfig,
  type Resource,
} from "@/lib/missio/serve-join/pco-services";
import { sastDateOf } from "./schedule";

/**
 * Who gets the Sunday feedback link, from Planning Center Services.
 * GET only, through the shared PCO client (pcoGet / pcoGetAll, the shared
 * per-process rate limiter, 8 s timeouts, one 429 retry). Never writes to PCO.
 *
 * Recipients: CONFIRMED (status "C") PlanPerson rows on last Sunday's plan,
 * on any team (all nine Missio Sunday teams, mapped or PCO-only), whose
 * team_position_name is a lead position (isLeadPosition below).
 *
 * Phone numbers: read live from the People API at send time
 * (lookupLeadContacts), kept in memory for that run only, never stored and
 * never logged.
 */

/**
 * Lead position rule. Planning Center's real position names are like
 * "Hospitality Lead", "Setup/Teardown Lead", "Worship Leader",
 * "Service Leader" and "Service Host", so an exact match on "Lead" would miss
 * almost everyone. The rule:
 *
 *   normalise: drop a trailing "(...)", lower-case, split on anything that
 *   isn't a letter or digit; then the LAST word must be exactly
 *   "lead", "leader" or "host".
 *
 * So "Lead", "Leader", "Host", "Service Host", "Team Lead", "Co-Lead",
 * "Intercession Lead (AM)" and "Worship Leader" match. "Lead Vocals",
 * "Lead Guitar", "Leaders", "Hostess", "Hospitality", "Leadership Team" and
 * "Lead Usher" don't (whole words only, and the lead word has to be last).
 */
export const LEAD_POSITION_WORDS: ReadonlySet<string> = new Set(["lead", "leader", "host"]);

export function isLeadPosition(name: string | null | undefined): boolean {
  if (typeof name !== "string") return false;
  const words = name
    .replace(/\s*\([^)]*\)\s*$/, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const last = words.at(-1);
  return Boolean(last && LEAD_POSITION_WORDS.has(last));
}

export type SundayLead = {
  pcoPlanId: string;
  pcoTeamId: string;
  pcoPersonId: string;
  hubTeamId: string | null;
  /** Live PCO team name, else the team map's (cleanTeamName); null when neither is usable. */
  teamName: string | null;
  /** The matching PCO position name (first one if they hold two). */
  position: string;
};

export type LastSundayRecipients =
  | { status: "ok"; serviceDate: string; planId: string; leads: SundayLead[] }
  | { status: "no_plan"; serviceDate: string };

const DIGITS = /^[0-9]{1,20}$/;

/** The plan whose first service time (sort_date) falls on `serviceDate` in SAST. */
export function pickPlanForDate(plans: ListBody, serviceDate: string): Resource | null {
  return (plans.data ?? []).find((row) => row.id && sastDateOf(str(row.attributes?.sort_date)) === serviceDate) ?? null;
}

/**
 * Team id → { name, hubTeamId } for live (not archived or deleted) teams.
 * name is the live PCO team name, else the PCO Sundays team map's name
 * (Review's order, as inviteTeamName), normalised by cleanTeamName; null when
 * neither is usable (the insert then stores "PCO team <id>").
 */
export function teamDirectory(
  teams: ListBody,
  config: PcoSundaysConfig
): Map<string, { name: string | null; hubTeamId: string | null }> {
  const live = (teams.data ?? []).filter((row) => row.id && !row.attributes?.archived_at && !row.attributes?.deleted_at);
  const matches = matchPcoTeamConfigs(live, config);
  const out = new Map<string, { name: string | null; hubTeamId: string | null }>();
  for (const row of live) {
    const match = matches.get(String(row.id));
    out.set(String(row.id), {
      name: cleanTeamName(str(row.attributes?.name)) ?? cleanTeamName(match?.pcoTeamName),
      hubTeamId: match?.hubTeamId ?? null,
    });
  }
  return out;
}

/** Pure: plan team_members → one lead per (team, person). Confirmed only. */
export function selectLeads(
  planId: string,
  members: ListBody,
  teams: Map<string, { name: string | null; hubTeamId: string | null }>
): SundayLead[] {
  const out = new Map<string, SundayLead>();
  for (const row of members.data ?? []) {
    if (String(row.attributes?.status ?? "").toUpperCase() !== "C") continue;
    const position = str(row.attributes?.team_position_name);
    if (!position || !isLeadPosition(position)) continue;
    const teamId = relId(row, "team");
    const personId = relId(row, "person");
    if (!teamId || !personId || !DIGITS.test(teamId) || !DIGITS.test(personId)) continue;
    const key = `${teamId}:${personId}`;
    if (out.has(key)) continue;
    const team = teams.get(teamId);
    out.set(key, {
      pcoPlanId: planId,
      pcoTeamId: teamId,
      pcoPersonId: personId,
      hubTeamId: team?.hubTeamId ?? null,
      teamName: team?.name ?? null,
      position: [...position].slice(0, 200).join(""),
    });
  }
  return [...out.values()];
}

function fullDeps(deps: PcoServicesDeps): Required<PcoServicesDeps> {
  return { fetchImpl: deps.fetchImpl ?? fetch, clock: deps.clock ?? realClock, limiter: deps.limiter ?? sharedLimiter };
}

const serviceTypeUrl = (serviceTypeId: string) => `${PCO_SERVICES}/service_types/${encodeURIComponent(serviceTypeId)}`;

/** Live teams on the service type (names for the template and the summary). */
export async function fetchTeamDirectory(
  config: PcoSundaysConfig,
  auth: string,
  deps: PcoServicesDeps = {}
): Promise<Map<string, { name: string | null; hubTeamId: string | null }>> {
  const teams = await pcoGetAll(`${serviceTypeUrl(config.serviceTypeId)}/teams?per_page=100`, auth, fullDeps(deps));
  return teamDirectory(teams, config);
}

/**
 * Last Sunday's plan (the past plan whose date is `serviceDate`), then its
 * team members and the service type's teams. Throws
 * PcoServicesUnavailableError when Planning Center can't be read.
 */
export async function loadLastSundayRecipients(
  serviceDate: string,
  config: PcoSundaysConfig,
  auth: string,
  deps: PcoServicesDeps = {}
): Promise<LastSundayRecipients> {
  const full = fullDeps(deps);
  const st = serviceTypeUrl(config.serviceTypeId);
  const plans = await pcoGet(`${st}/plans?filter=past&order=-sort_date&per_page=5`, auth, full);
  const plan = pickPlanForDate(plans, serviceDate);
  if (!plan?.id) return { status: "no_plan", serviceDate };
  const planId = String(plan.id);
  const [members, teams] = await Promise.all([
    pcoGetAll(`${st}/plans/${encodeURIComponent(planId)}/team_members?per_page=100`, auth, full),
    pcoGetAll(`${st}/teams?per_page=100`, auth, full),
  ]);
  return { status: "ok", serviceDate, planId, leads: selectLeads(planId, members, teamDirectory(teams, config)) };
}

// --- live People read (phones and first names, never stored) ----------------

/** In memory for one run only. Never stored, never logged. */
export type LeadContact = { e164: string | null; firstName: string | null; name: string | null };

const PEOPLE_BATCH = 100;

/**
 * The Missio WhatsApp normaliser (whatsapp/phone.whatsAppE164), the same one
 * thread keys use, so the opt-out lookup and the Graph `to` match WhatsApp's
 * form (+270… → +27…, 0027…, 082…, 82…).
 */
export function toWhatsAppE164(value: string | null): string | null {
  return whatsAppE164(value);
}

function phoneOf(row: Resource): string | null {
  const a = row.attributes ?? {};
  return toWhatsAppE164(str(a.e164)) ?? toWhatsAppE164(str(a.international)) ?? toWhatsAppE164(str(a.number));
}

/** Mobile first, then primary, then any; blocked numbers are skipped. */
export function pickWhatsAppPhone(rows: readonly Resource[]): string | null {
  const usable = rows.filter((row) => row.attributes?.blocked !== true && phoneOf(row));
  const mobile = (row: Resource) => String(row.attributes?.location ?? "").toLowerCase() === "mobile";
  const primary = (row: Resource) => row.attributes?.primary === true;
  const best =
    usable.find((r) => mobile(r) && primary(r)) ?? usable.find(mobile) ?? usable.find(primary) ?? usable[0] ?? null;
  return best ? phoneOf(best) : null;
}

/** Pure: People API rows (include=phone_numbers) → contacts by person id. */
export function contactsFromPeople(body: ListBody): Map<string, LeadContact> {
  const included = new Map<string, Resource>();
  for (const row of body.included ?? []) if (row.type && row.id) included.set(`${row.type}:${row.id}`, row);
  const out = new Map<string, LeadContact>();
  for (const person of body.data ?? []) {
    if (!person.id) continue;
    const refs = person.relationships?.phone_numbers?.data;
    const phones = (Array.isArray(refs) ? refs : [])
      .map((ref) => included.get(`PhoneNumber:${ref?.id}`))
      .filter((row): row is Resource => Boolean(row));
    const a = person.attributes ?? {};
    const firstName = str(a.first_name) ?? str(a.given_name) ?? str(a.name)?.split(/\s+/)[0] ?? null;
    const name = str(a.name) ?? ([str(a.first_name), str(a.last_name)].filter(Boolean).join(" ") || null);
    out.set(String(person.id), { e164: pickWhatsAppPhone(phones), firstName, name });
  }
  return out;
}

/**
 * Live People GETs, 100 ids per request. Throws PcoServicesUnavailableError
 * when Planning Center can't be read. Callers hold the result in memory only.
 */
export async function lookupLeadContacts(
  personIds: readonly string[],
  auth: string,
  deps: PcoServicesDeps = {}
): Promise<Map<string, LeadContact>> {
  const ids = [...new Set(personIds)].filter((id) => DIGITS.test(id));
  const full = fullDeps(deps);
  const out = new Map<string, LeadContact>();
  for (let i = 0; i < ids.length; i += PEOPLE_BATCH) {
    const chunk = ids.slice(i, i + PEOPLE_BATCH);
    const body = await pcoGetAll(
      `${PCO_PEOPLE}/people?where[id]=${chunk.join(",")}&include=phone_numbers&per_page=${PEOPLE_BATCH}`,
      auth,
      full,
      PCO_PEOPLE
    );
    for (const [id, contact] of contactsFromPeople(body)) out.set(id, contact);
  }
  return out;
}

// --- live People read for the Remind button (email, never stored) -----------

/** Pure: People API rows (include=emails) → the best address by person id. Primary first; blocked skipped. */
export function emailsFromPeople(body: ListBody): Map<string, string | null> {
  const included = new Map<string, Resource>();
  for (const row of body.included ?? []) if (row.type && row.id) included.set(`${row.type}:${row.id}`, row);
  const out = new Map<string, string | null>();
  for (const person of body.data ?? []) {
    if (!person.id) continue;
    const refs = person.relationships?.emails?.data;
    const rows = (Array.isArray(refs) ? refs : [])
      .map((ref) => included.get(`Email:${ref?.id}`))
      .filter((row): row is Resource => Boolean(row))
      .filter((row) => row.attributes?.blocked !== true && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(row.attributes?.address) ?? ""));
    const best = rows.find((row) => row.attributes?.primary === true) ?? rows[0] ?? null;
    out.set(String(person.id), best ? (str(best.attributes?.address) ?? "").toLowerCase() : null);
  }
  return out;
}

/** Live People GETs for email addresses, 100 ids per request. In memory only. */
export async function lookupLeadEmails(
  personIds: readonly string[],
  auth: string,
  deps: PcoServicesDeps = {}
): Promise<Map<string, string | null>> {
  const ids = [...new Set(personIds)].filter((id) => DIGITS.test(id));
  const full = fullDeps(deps);
  const out = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += PEOPLE_BATCH) {
    const chunk = ids.slice(i, i + PEOPLE_BATCH);
    const body = await pcoGetAll(
      `${PCO_PEOPLE}/people?where[id]=${chunk.join(",")}&include=emails&per_page=${PEOPLE_BATCH}`,
      auth,
      full,
      PCO_PEOPLE
    );
    for (const [id, email] of emailsFromPeople(body)) out.set(id, email);
  }
  return out;
}
