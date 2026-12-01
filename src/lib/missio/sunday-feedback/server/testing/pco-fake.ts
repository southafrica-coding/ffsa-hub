import { PcoRateLimiter, type Clock, type PcoServicesDeps } from "@/lib/missio/serve-join/pco-services";

/**
 * A fake Planning Center for tests: last Sunday's plan (29 Nov 2026) on the
 * Missio Sunday service type, its nine teams, their PlanPerson rows and a
 * People read with phone numbers. Every request is recorded; anything but a
 * GET throws, so a test fails if code ever tries to write to PCO.
 */

/** Numeric, like real PCO ids, so 472's digits CHECKs hold. */
export const PLAN_29 = "81234529";
export const PLAN_22 = "81234522";

export const TEAMS = [
  { id: "1", name: "Audio/Visual" },
  { id: "2", name: "Setup/Teardown Team" },
  { id: "3", name: "Ushers" },
  { id: "4", name: "Kids Ministry" },
  { id: "5", name: "Intercession" },
  { id: "6", name: "Hospitality" },
  { id: "7", name: "Worship Team" },
  { id: "8", name: "Service Leaders" },
  { id: "9", name: "Host" },
];

type Member = { person: string; team: string; position: string; status: "C" | "U" | "D" };

/** One confirmed lead per team (1001–1009), plus rows that must NOT be picked. */
export const MEMBERS: Member[] = [
  { person: "1001", team: "1", position: "Audio/Visual Lead", status: "C" },
  { person: "1002", team: "2", position: "Setup/Teardown Lead", status: "C" },
  { person: "1003", team: "3", position: "Lead", status: "C" },
  { person: "1004", team: "4", position: "Kids Leader", status: "C" },
  { person: "1005", team: "5", position: "Intercession Lead", status: "C" },
  { person: "1006", team: "6", position: "Hospitality Lead", status: "C" },
  { person: "1007", team: "7", position: "Worship Leader", status: "C" },
  { person: "1008", team: "8", position: "Service Leader", status: "C" },
  { person: "1009", team: "9", position: "Service Host", status: "C" },
  // Same person leading a second team: a second invite.
  { person: "1001", team: "9", position: "Host", status: "C" },
  // Same person, two lead positions on one team: still one invite.
  { person: "1005", team: "5", position: "Leader", status: "C" },
  // Not leads, or not confirmed.
  { person: "2001", team: "7", position: "Lead Vocals", status: "C" },
  { person: "2002", team: "1", position: "Camera", status: "C" },
  { person: "2003", team: "6", position: "Hospitality Lead", status: "U" },
  { person: "2004", team: "4", position: "Kids Leader", status: "D" },
  { person: "2005", team: "3", position: "Leadership Team", status: "C" },
];

type Phone = { number?: string; e164?: string; location?: string; primary?: boolean; blocked?: boolean };

export const PEOPLE: Record<string, { first: string; last: string; phones: Phone[] }> = {
  "1001": { first: "Thandi", last: "Mokoena", phones: [{ number: "011 555 0000", location: "Home", primary: true }, { e164: "+27821110001", location: "Mobile" }] },
  "1002": { first: "Pieter", last: "Botha", phones: [{ number: "082 111 0002", location: "Mobile", primary: true }] },
  "1003": { first: "Ayanda", last: "Dlamini", phones: [] },
  "1004": { first: "Grace", last: "Naidoo", phones: [{ number: "+270821110004", location: "Mobile", primary: true }] },
  "1005": { first: "Sipho", last: "Khumalo", phones: [{ e164: "+27821110005", location: "Mobile", primary: true }] },
  // Typed the way people do: +27 with the local 0 kept, and nine digits with no 0.
  "1006": { first: "Lerato", last: "Molefe", phones: [{ number: "+27 (0)82 111 0006", location: "Mobile", primary: true }] },
  "1007": { first: "Johan", last: "Smit", phones: [{ number: "82 111 0007", location: "Mobile", primary: true }] },
  "1008": { first: "Nomsa", last: "Zulu", phones: [{ e164: "+27821110008", location: "Mobile", primary: true }] },
  "1009": { first: "Ruth", last: "Adams", phones: [{ e164: "+27821110009", location: "Mobile", primary: true, blocked: true }] },
};

export type PcoFakeOptions = {
  /** Past plans as [id, sort_date]. Default: 29 Nov (PLAN_29) then 22 Nov (PLAN_22). */
  plans?: Array<[string, string]>;
  members?: Member[];
  failPeople?: boolean;
  /** Override live PCO team names by team id (e.g. blank or very long). */
  teamNames?: Record<string, string>;
  failAll?: boolean;
};

export function pcoFake(options: PcoFakeOptions = {}) {
  const requests: Array<{ method: string; url: string }> = [];
  const plans = options.plans ?? [
    [PLAN_29, "2026-11-29T07:30:00Z"],
    [PLAN_22, "2026-11-22T07:30:00Z"],
  ];
  const members = options.members ?? MEMBERS;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    requests.push({ method, url });
    if (method !== "GET") throw new Error(`PCO write attempted: ${method} ${url}`);
    if (options.failAll) return json({ errors: [] }, 503);
    const u = new URL(url);
    if (/\/service_types\/1846441\/plans$/.test(u.pathname)) {
      return json({ data: plans.map(([id, sort]) => ({ type: "Plan", id, attributes: { sort_date: sort, dates: "x" } })) });
    }
    const tm = /\/service_types\/1846441\/plans\/([^/]+)\/team_members$/.exec(u.pathname);
    if (tm) {
      const rows = tm[1] === PLAN_29 ? members : [{ person: "9999", team: "1", position: "Lead", status: "C" as const }];
      return json({
        data: rows.map((m, i) => ({
          type: "PlanPerson",
          id: `pp${i}`,
          attributes: { status: m.status, team_position_name: m.position, name: `${PEOPLE[m.person]?.first ?? "X"} ${PEOPLE[m.person]?.last ?? "Y"}` },
          relationships: { team: { data: { type: "Team", id: m.team } }, person: { data: { type: "Person", id: m.person } } },
        })),
      });
    }
    if (/\/service_types\/1846441\/teams$/.test(u.pathname)) {
      return json({ data: TEAMS.map((t) => ({ type: "Team", id: t.id, attributes: { name: options.teamNames?.[t.id] ?? t.name } })) });
    }
    if (u.pathname === "/people/v2/people") {
      if (options.failPeople) return json({ errors: [] }, 500);
      const ids = (u.searchParams.get("where[id]") ?? "").split(",").filter(Boolean);
      const data: unknown[] = [];
      const included: unknown[] = [];
      for (const id of ids) {
        const p = PEOPLE[id];
        if (!p) continue;
        const phoneIds = p.phones.map((_, i) => `${id}-ph${i}`);
        data.push({
          type: "Person",
          id,
          attributes: { first_name: p.first, last_name: p.last, name: `${p.first} ${p.last}` },
          relationships: { phone_numbers: { data: phoneIds.map((pid) => ({ type: "PhoneNumber", id: pid })) } },
        });
        p.phones.forEach((ph, i) => included.push({ type: "PhoneNumber", id: phoneIds[i], attributes: ph }));
      }
      return json({ data, included });
    }
    return json({ errors: [{ title: "not found" }] }, 404);
  }) as typeof fetch;

  const clock: Clock = { now: () => Date.now(), sleep: async () => undefined };
  const deps: PcoServicesDeps = { fetchImpl, clock, limiter: new PcoRateLimiter(clock, 100_000) };
  return { deps, requests };
}

export const PCO_ENV = { PCO_APP_ID: "app", PCO_SECRET: "secret", NEXT_PUBLIC_APP_URL: "https://hub.test" };
