// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — detection
// ────────────────────────────────────────────────────────────
// Server only for the fetch; the rest is pure.
//
// PCO has no plan_person event, so the source of truth is a poll of the
// future plans' team_members (every 5 minutes, plus a plan.updated webhook
// as a hint). Reads share the Sundays loader's limiter (one PCO token).
//
// When a request is due (plan §3): status U, the plan is in the future,
// and PCO has made it visible to the volunteer: notification_sent_at is
// set, or Prepared is off. A Prepared row that hasn't been sent is
// penciled in and is never messaged. No reminders (Jack, 30 Nov 2026).

import {
  PCO_PEOPLE,
  PCO_SERVICES,
  pcoGet,
  pcoGetAll,
  realClock,
  relId,
  sharedLimiter,
  str,
  type ListBody,
  type PcoServicesDeps,
  type Resource,
} from "../serve-join/pco-services";
import { toE164 } from "../serve-join/pco-roster";
import { whatsAppE164 } from "../whatsapp/phone";
import type { AssignmentInput, AssignmentRow, PcoStatus } from "./types";

/** How many future plans one cycle looks at. */
export const NOTIFY_PLAN_LIMIT = 6;
const PEOPLE_BATCH = 100;
const DIGITS = /^\d{1,20}$/;

function pcoStatus(value: unknown): PcoStatus {
  const code = String(value ?? "").toUpperCase();
  return code === "C" || code === "D" ? code : "U";
}

function capped(value: string | null, max: number): string | null {
  return value ? value.slice(0, max) : null;
}

function isoOrNull(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** One plan's team_members as assignment rows. Rows without numeric ids are skipped. */
export function assignmentsFromTeamMembers(
  serviceTypeId: string,
  plan: Resource,
  members: ListBody,
  teamNames: ReadonlyMap<string, string>
): AssignmentInput[] {
  const planId = String(plan.id ?? "");
  if (!DIGITS.test(planId)) return [];
  const planStartsAt = isoOrNull(plan.attributes?.sort_date);
  const out: AssignmentInput[] = [];
  for (const row of members.data ?? []) {
    const planPersonId = String(row.id ?? "");
    const pcoPersonId = relId(row, "person") ?? "";
    if (!DIGITS.test(planPersonId) || !DIGITS.test(pcoPersonId)) continue;
    const teamId = relId(row, "team");
    const pcoTeamId = teamId && DIGITS.test(teamId) ? teamId : null;
    const a = row.attributes ?? {};
    out.push({
      serviceTypeId,
      planId,
      planPersonId,
      pcoPersonId,
      pcoTeamId,
      pcoTeamName: capped(pcoTeamId ? (teamNames.get(pcoTeamId) ?? null) : null, 200),
      positionName: capped(str(a.team_position_name), 200),
      planStartsAt,
      pcoStatus: pcoStatus(a.status),
      // PCO omits it on old rows; missing means not Prepared.
      prepareNotification: a.prepare_notification === true,
      notificationSentAt: isoOrNull(a.notification_sent_at),
      declineReason: capped(str(a.decline_reason), 1000),
      rescheduleDeclines: capped(str(a.reschedule_declines), 60),
      canAcceptPartial: a.can_accept_partial === true,
    });
  }
  return out;
}

/** Pure: is a WhatsApp request due for this row now? */
export function requestDue(row: Pick<AssignmentRow, "pcoStatus" | "prepareNotification" | "notificationSentAt" | "planStartsAt" | "removedFromPcoAt">, now: Date): boolean {
  if (row.removedFromPcoAt) return false;
  if (row.pcoStatus !== "U") return false;
  const starts = row.planStartsAt ? Date.parse(row.planStartsAt) : NaN;
  if (Number.isNaN(starts) || starts <= now.getTime()) return false;
  // Prepared and never sent: penciled in, not visible to them yet.
  if (row.prepareNotification && !row.notificationSentAt) return false;
  return true;
}

/** One request per (plan_person_id, notification_sent_at). A new PCO notification allows a new one. */
export function requestKey(row: Pick<AssignmentRow, "planPersonId" | "notificationSentAt">): string {
  return `request:${row.planPersonId}:${row.notificationSentAt ?? "visible"}`;
}

export type FuturePlans = {
  serviceTypeId: string;
  /** Plans whose team_members were read in full: safe to soft-remove missing rows. */
  plans: Array<{ planId: string; assignments: AssignmentInput[] }>;
};

function fullDeps(deps: PcoServicesDeps): Required<PcoServicesDeps> {
  return { fetchImpl: deps.fetchImpl ?? fetch, clock: deps.clock ?? realClock, limiter: deps.limiter ?? sharedLimiter };
}

/** GET the next future plans and their team_members. Throws PcoServicesUnavailableError if the plan list fails. */
export async function fetchFuturePlans(serviceTypeId: string, auth: string, deps: PcoServicesDeps = {}): Promise<FuturePlans> {
  const full = fullDeps(deps);
  const st = `${PCO_SERVICES}/service_types/${encodeURIComponent(serviceTypeId)}`;
  const plans = await pcoGet(`${st}/plans?filter=future&order=sort_date&per_page=${NOTIFY_PLAN_LIMIT}`, auth, full);
  const teams = await pcoGetAll(`${st}/teams?per_page=100`, auth, full);
  const teamNames = new Map<string, string>();
  for (const t of teams.data ?? []) {
    const name = str(t.attributes?.name);
    if (t.id && name) teamNames.set(String(t.id), name);
  }
  const out: FuturePlans = { serviceTypeId, plans: [] };
  for (const plan of (plans.data ?? []).slice(0, NOTIFY_PLAN_LIMIT)) {
    if (!plan.id || !DIGITS.test(String(plan.id))) continue;
    try {
      const members = await pcoGetAll(`${st}/plans/${encodeURIComponent(String(plan.id))}/team_members?per_page=100`, auth, full);
      out.plans.push({ planId: String(plan.id), assignments: assignmentsFromTeamMembers(serviceTypeId, plan, members, teamNames) });
    } catch {
      // One plan failing doesn't stop the others; its rows are left as they were.
      console.error("[missio-pco-notify] team_members read failed");
    }
  }
  return out;
}

/** Re-GET one PlanPerson from its plan's team_members (the singular path 404s after a decline). */
export async function fetchTeamMemberStatus(
  assignment: Pick<AssignmentRow, "serviceTypeId" | "planId" | "planPersonId">,
  auth: string,
  deps: PcoServicesDeps = {}
): Promise<{ pcoStatus: PcoStatus; declineReason: string | null } | null> {
  const full = fullDeps(deps);
  const url = `${PCO_SERVICES}/service_types/${encodeURIComponent(assignment.serviceTypeId)}/plans/${encodeURIComponent(assignment.planId)}/team_members?per_page=100`;
  const body = await pcoGetAll(url, auth, full);
  const row = (body.data ?? []).find((r) => String(r.id) === assignment.planPersonId);
  if (!row) return null;
  return { pcoStatus: pcoStatus(row.attributes?.status), declineReason: capped(str(row.attributes?.decline_reason), 1000) };
}

export type PcoContact = { firstName: string | null; e164: string | null };

function mobileFirst(rows: Resource[]): string | null {
  const usable = rows
    .filter((r) => r.attributes?.blocked !== true)
    .map((r) => ({
      row: r,
      e164: whatsAppE164(toE164(str(r.attributes?.e164)) ?? toE164(str(r.attributes?.international)) ?? toE164(str(r.attributes?.number))),
    }))
    .filter((x): x is { row: Resource; e164: string } => Boolean(x.e164));
  const isMobile = (r: Resource) => String(r.attributes?.location ?? "").toLowerCase() === "mobile";
  const pick =
    usable.find((x) => isMobile(x.row) && x.row.attributes?.primary === true) ??
    usable.find((x) => isMobile(x.row)) ??
    usable.find((x) => x.row.attributes?.primary === true) ??
    usable[0];
  return pick?.e164 ?? null;
}

/** First name and WhatsApp number per PCO person id, batched. Missing people aren't in the map. Never logged. */
export async function fetchPcoContacts(personIds: readonly string[], auth: string, deps: PcoServicesDeps = {}): Promise<Map<string, PcoContact>> {
  const full = fullDeps(deps);
  const ids = [...new Set(personIds)].filter((id) => DIGITS.test(id));
  const out = new Map<string, PcoContact>();
  for (let i = 0; i < ids.length; i += PEOPLE_BATCH) {
    const chunk = ids.slice(i, i + PEOPLE_BATCH);
    const body = await pcoGetAll(
      `${PCO_PEOPLE}/people?where[id]=${chunk.join(",")}&include=phone_numbers&per_page=${PEOPLE_BATCH}`,
      auth,
      full,
      PCO_PEOPLE
    );
    const phones = new Map<string, Resource>();
    for (const inc of body.included ?? []) if (inc.type === "PhoneNumber" && inc.id) phones.set(String(inc.id), inc);
    for (const person of body.data ?? []) {
      if (!person.id) continue;
      const refs = person.relationships?.phone_numbers?.data;
      const rows = Array.isArray(refs) ? refs.map((ref) => phones.get(String(ref?.id))).filter((r): r is Resource => Boolean(r)) : [];
      const a = person.attributes ?? {};
      out.set(String(person.id), { firstName: str(a.first_name) ?? str(a.given_name) ?? null, e164: mobileFirst(rows) });
    }
  }
  return out;
}
