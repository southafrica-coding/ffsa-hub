import "server-only";
import { NextResponse } from "next/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { isPcoSundaysEnabled } from "./flags";
import { pcoBasicAuth } from "./pco-client";
import {
  PCO_PEOPLE,
  PCO_SERVICES,
  PCO_SUNDAY_CACHE_TTL_MS,
  PCO_SUNDAY_FAILURE_TTL_MS,
  PcoServicesUnavailableError,
  loadPcoSundaysConfig,
  matchPcoTeamConfigs,
  pcoPublicTeamKey,
  pcoGet,
  pcoGetAll,
  planFromResource,
  realClock,
  relId,
  sharedLimiter,
  str,
  type ListBody,
  type PcoPublicTeamKey,
  type PcoServicesDeps,
  type PcoSundayPlan,
  type PcoSundayTeamConfig,
  type PcoSundaysConfig,
  type Resource,
} from "./pco-services";

/**
 * Leader-only Missio Sunday team roster from Planning Center (read-only GETs).
 *
 * Unlike the count-only plan summary in ./pco-services, this carries personal
 * data: names, primary email and phone, decline reasons and blockouts. So the
 * only exported loader checks the caller's Missio role first, and nothing
 * here may be used on a public or signed-out surface.
 */

/**
 * Who sees volunteer contact details and decline reasons (Jack, 30 Nov 2026):
 * Missio pastors and team leaders. Coaches and house church leaders don't.
 * team_leader is not scoped to the leader's own PCO team yet: nothing links a
 * Hub user to a PCO team today, so a team leader sees every Sunday team.
 */
export const MISSIO_SUNDAY_ROSTER_ROLES = ["pastor", "team_leader"] as const;

/** Plans shown in the "next few Sundays" columns. */
export const PCO_ROSTER_PLAN_COUNT = 4;
/** Upcoming blockouts kept per person. */
export const PCO_ROSTER_MAX_BLOCKOUTS = 10;
/** Parallel per-person GETs (blockouts, past schedules). */
const PER_PERSON_CONCURRENCY = 4;
/** People API ids per batched read. */
const PEOPLE_BATCH = 100;

export type PcoRosterStatus = "confirmed" | "pending" | "declined" | "not_scheduled";

export type PcoRosterBlockout = {
  startsAt: string;
  endsAt: string;
  reason: string | null;
  repeats: boolean;
};

export type PcoRosterMember = {
  pcoPersonId: string;
  name: string;
  /** Team positions the person is assigned to on this team in PCO. */
  positions: string[];
  selectedPlan: { status: PcoRosterStatus; positions: string[]; declineReason: string | null };
  email: string | null;
  /** Display only: E.164 when it could be worked out, otherwise PCO's number as entered. Never link it. */
  phone: string | null;
  /** The same phone as E.164 (^\+[1-9]\d{7,14}$), or null. Only this may be used for tel:/WhatsApp links. */
  phoneE164: string | null;
  /** Last confirmed past schedule on this team (ISO), or null. */
  lastServedAt: string | null;
  /** Future blockouts, earliest first; null when they couldn't be read. */
  blockouts: PcoRosterBlockout[] | null;
  /** One entry per roster.plans plan, same order. */
  upcoming: Array<{ planId: string; sortDate: string | null; status: PcoRosterStatus }>;
};

export type PcoSundayRosterStatus =
  | "ok"
  | "disabled"
  | "not_configured"
  | "no_upcoming_plan"
  | "unavailable"
  | "not_found";

export type PcoSundayRoster = {
  status: PcoSundayRosterStatus;
  team: RosterTeam | null;
  /** The selected plan (default: the next one). */
  plan: PcoSundayPlan | null;
  /** The next up to PCO_ROSTER_PLAN_COUNT plans, in date order. */
  plans: PcoSundayPlan[];
  members: PcoRosterMember[];
  /** True when contacts, blockouts or last-served dates failed to load for someone. */
  partial: boolean;
  fetchedAt: string | null;
};

export type PcoRosterRaw = {
  /** Next future plans, include=plan_times. */
  plans: ListBody;
  /** Team members (PlanPerson rows) per plan id, all teams. */
  planMembers: Record<string, ListBody>;
  /** person_team_position_assignments for the team, include=person,team_position. */
  assignments: ListBody;
  /** People API rows with include=emails,phone_numbers; null when the read failed. */
  people: ListBody | null;
  /** Future blockouts per person id; null when that read failed. */
  blockouts: Record<string, ListBody | null>;
  /** Past schedules on this team per person id; null when that read failed. */
  pastSchedules: Record<string, ListBody | null>;
};

export type RosterTeam = {
  pcoTeamId: string;
  name: string;
  hubTeamId: string | null;
  isPublic: boolean;
  /** Public serve-form key (the Invite ?team= value); null for private or unmapped teams. */
  publicKey: PcoPublicTeamKey | null;
};

function emptyRoster(status: PcoSundayRosterStatus, fetchedAt: string | null = null): PcoSundayRoster {
  return { status, team: null, plan: null, plans: [], members: [], partial: false, fetchedAt };
}

function rosterStatus(value: unknown): PcoRosterStatus {
  const code = String(value ?? "").toUpperCase();
  if (code === "C") return "confirmed";
  if (code === "D") return "declined";
  return "pending";
}

const STATUS_ORDER: Record<PcoRosterStatus, number> = { confirmed: 0, pending: 1, declined: 2, not_scheduled: 3 };

function personName(row: Resource | undefined): string | null {
  const a = row?.attributes ?? {};
  return (
    str(a.full_name) ??
    str(a.name) ??
    ([str(a.first_name), str(a.last_name)].filter(Boolean).join(" ") || null)
  );
}

/**
 * PCO's e164 is used when present. Otherwise a South African local number
 * (0 plus 9 digits, any spacing) becomes +27...; anything else is returned as PCO has it.
 */
export function toE164(value: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  if (/^0\d{9}$/.test(digits)) return `+27${digits.slice(1)}`;
  if (/^27\d{9}$/.test(digits)) return `+${digits}`;
  return null;
}

function pickRow(rows: Resource[], value: (row: Resource) => string | null): Resource | null {
  const usable = rows.filter((row) => row.attributes?.blocked !== true && value(row));
  return usable.find((row) => row.attributes?.primary === true) ?? usable[0] ?? null;
}

function pickContact(rows: Resource[], value: (row: Resource) => string | null): string | null {
  const row = pickRow(rows, value);
  return row ? value(row) : null;
}

function phoneE164Of(row: Resource): string | null {
  return (
    toE164(str(row.attributes?.e164)) ??
    toE164(str(row.attributes?.international)) ??
    toE164(str(row.attributes?.number))
  );
}

function phoneDisplay(row: Resource): string | null {
  return phoneE164Of(row) ?? str(row.attributes?.number);
}

/** Resolve a PCO team id or a Hub team id to a team on the service type. */
export function resolveRosterTeam(
  teamId: string,
  teams: ListBody,
  config: PcoSundaysConfig
): RosterTeam | null {
  const live = (teams.data ?? []).filter((row) => row.id && !row.attributes?.archived_at && !row.attributes?.deleted_at);
  const matches = matchPcoTeamConfigs(live, config);
  const asTeam = (row: Resource): RosterTeam => {
    const name = str(row.attributes?.name) ?? "Team";
    const matched: PcoSundayTeamConfig | null = matches.get(String(row.id)) ?? null;
    const hubTeamId = matched?.hubTeamId ?? null;
    const isPublic = matched?.isPublic ?? false;
    return { pcoTeamId: String(row.id), name, hubTeamId, isPublic, publicKey: pcoPublicTeamKey(hubTeamId, isPublic) };
  };
  const byId = live.find((row) => String(row.id) === teamId);
  if (byId) return asTeam(byId);
  const byHub = live.map(asTeam).find((team) => team.hubTeamId === teamId);
  return byHub ?? null;
}

/** Pure: raw PCO reads to a roster for one team. No network. */
export function buildTeamRoster(
  raw: PcoRosterRaw,
  team: RosterTeam,
  selectedPlanId: string | null,
  fetchedAt: string
): PcoSundayRoster {
  const plans = (raw.plans.data ?? []).filter((row) => row.id).map((row) => planFromResource(row, raw.plans.included ?? []));
  const plan = selectedPlanId ? (plans.find((p) => p.id === selectedPlanId) ?? null) : (plans[0] ?? null);
  if (selectedPlanId && !plan) return emptyRoster("not_found", fetchedAt);

  type Work = {
    member: PcoRosterMember;
    positions: Set<string>;
  };
  const work = new Map<string, Work>();
  const ensure = (personId: string, name: string | null): Work => {
    let entry = work.get(personId);
    if (!entry) {
      entry = {
        member: {
          pcoPersonId: personId,
          name: name ?? "Unknown",
          positions: [],
          selectedPlan: { status: "not_scheduled", positions: [], declineReason: null },
          email: null,
          phone: null,
          phoneE164: null,
          lastServedAt: null,
          blockouts: null,
          upcoming: [],
        },
        positions: new Set(),
      };
      work.set(personId, entry);
    } else if (entry.member.name === "Unknown" && name) {
      entry.member.name = name;
    }
    return entry;
  };

  const included = new Map<string, Resource>();
  for (const row of raw.assignments.included ?? []) if (row.type && row.id) included.set(`${row.type}:${row.id}`, row);

  for (const row of raw.assignments.data ?? []) {
    const personId = relId(row, "person");
    if (!personId) continue;
    const entry = ensure(personId, personName(included.get(`Person:${personId}`)));
    const positionId = relId(row, "team_position");
    const position = positionId ? str(included.get(`TeamPosition:${positionId}`)?.attributes?.name) : null;
    if (position) entry.positions.add(position);
  }

  // Per plan: this team's PlanPerson rows by person.
  const scheduled = new Map<string, Map<string, Resource[]>>();
  for (const p of plans) {
    const byPerson = new Map<string, Resource[]>();
    for (const row of raw.planMembers[p.id]?.data ?? []) {
      if (relId(row, "team") !== team.pcoTeamId) continue;
      const personId = relId(row, "person");
      if (!personId) continue;
      byPerson.set(personId, [...(byPerson.get(personId) ?? []), row]);
    }
    scheduled.set(p.id, byPerson);
  }

  // Anyone scheduled on the selected plan for this team is on the roster too.
  if (plan) {
    for (const [personId, rows] of scheduled.get(plan.id) ?? []) ensure(personId, str(rows[0]?.attributes?.name));
  }

  const statusOf = (rows: Resource[] | undefined): PcoRosterStatus => {
    if (!rows?.length) return "not_scheduled";
    const statuses = rows.map((row) => rosterStatus(row.attributes?.status));
    return statuses.sort((a, b) => STATUS_ORDER[a] - STATUS_ORDER[b])[0];
  };

  const people = new Map<string, Resource>();
  const peopleIncluded = new Map<string, Resource>();
  for (const row of raw.people?.data ?? []) if (row.id) people.set(String(row.id), row);
  for (const row of raw.people?.included ?? []) if (row.type && row.id) peopleIncluded.set(`${row.type}:${row.id}`, row);
  const relRows = (row: Resource | undefined, key: string, type: string): Resource[] => {
    const data = row?.relationships?.[key]?.data;
    if (!Array.isArray(data)) return [];
    return data.map((ref) => peopleIncluded.get(`${type}:${ref?.id}`)).filter((r): r is Resource => Boolean(r));
  };

  let partial = raw.people === null;
  for (const [personId, entry] of work) {
    const m = entry.member;
    m.positions = [...entry.positions].sort((a, b) => a.localeCompare(b));

    if (plan) {
      const rows = scheduled.get(plan.id)?.get(personId);
      m.selectedPlan = {
        status: statusOf(rows),
        positions: [...new Set((rows ?? []).map((row) => str(row.attributes?.team_position_name)).filter((v): v is string => Boolean(v)))],
        declineReason:
          (rows ?? []).map((row) => (rosterStatus(row.attributes?.status) === "declined" ? str(row.attributes?.decline_reason) : null)).find(Boolean) ??
          null,
      };
    }
    m.upcoming = plans.map((p) => ({ planId: p.id, sortDate: p.sortDate, status: statusOf(scheduled.get(p.id)?.get(personId)) }));

    const person = people.get(personId);
    if (person && m.name === "Unknown") m.name = personName(person) ?? m.name;
    m.email = pickContact(relRows(person, "emails", "Email"), (row) => str(row.attributes?.address));
    const phoneRow = pickRow(relRows(person, "phone_numbers", "PhoneNumber"), phoneDisplay);
    m.phone = phoneRow ? phoneDisplay(phoneRow) : null;
    m.phoneE164 = phoneRow ? phoneE164Of(phoneRow) : null;

    const blockouts = raw.blockouts[personId];
    if (blockouts === null || blockouts === undefined) {
      partial = true;
      m.blockouts = null;
    } else {
      m.blockouts = (blockouts.data ?? [])
        .map((row): PcoRosterBlockout | null => {
          const startsAt = str(row.attributes?.starts_at);
          const endsAt = str(row.attributes?.ends_at);
          if (!startsAt || !endsAt) return null;
          const repeat = str(row.attributes?.repeat_frequency);
          return { startsAt, endsAt, reason: str(row.attributes?.reason), repeats: Boolean(repeat && repeat !== "no_repeat") };
        })
        .filter((b): b is PcoRosterBlockout => b !== null)
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .slice(0, PCO_ROSTER_MAX_BLOCKOUTS);
    }

    const past = raw.pastSchedules[personId];
    if (past === null || past === undefined) {
      partial = true;
    } else {
      m.lastServedAt =
        (past.data ?? [])
          .filter((row) => {
            if (rosterStatus(row.attributes?.status) !== "confirmed") return false;
            const onTeam = relId(row, "team");
            return onTeam === null || onTeam === team.pcoTeamId;
          })
          .map((row) => str(row.attributes?.sort_date))
          .filter((v): v is string => Boolean(v))
          .sort()
          .at(-1) ?? null;
    }
  }

  const members = [...work.values()]
    .map((entry) => entry.member)
    .sort(
      (a, b) =>
        STATUS_ORDER[a.selectedPlan.status] - STATUS_ORDER[b.selectedPlan.status] || a.name.localeCompare(b.name)
    );

  return {
    status: plan ? "ok" : "no_upcoming_plan",
    team,
    plan,
    plans,
    members,
    partial,
    fetchedAt,
  };
}

// --- fetch -------------------------------------------------------------------

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function orNull(read: Promise<ListBody>): Promise<ListBody | null> {
  try {
    return await read;
  } catch {
    return null;
  }
}

/**
 * Reads behind one team roster: plans + teams, then assignments and each plan's
 * team members, then one batched People read (100 ids per GET), then two GETs
 * per person (future blockouts, past schedules on this team).
 * Per-person and People failures degrade to null (roster.partial); the core
 * reads throw PcoServicesUnavailableError.
 */
export async function fetchRosterRaw(
  serviceTypeId: string,
  teamId: string,
  config: PcoSundaysConfig,
  auth: string,
  deps: PcoServicesDeps = {},
  planId: string | null = null
): Promise<{ team: RosterTeam; raw: PcoRosterRaw } | null> {
  const full: Required<PcoServicesDeps> = {
    fetchImpl: deps.fetchImpl ?? fetch,
    clock: deps.clock ?? realClock,
    limiter: deps.limiter ?? sharedLimiter,
  };
  const st = `${PCO_SERVICES}/service_types/${encodeURIComponent(serviceTypeId)}`;
  const [plans, teams] = await Promise.all([
    pcoGet(`${st}/plans?filter=future&order=sort_date&per_page=${PCO_ROSTER_PLAN_COUNT}&include=plan_times`, auth, full),
    pcoGetAll(`${st}/teams?per_page=100`, auth, full),
  ]);
  const team = resolveRosterTeam(teamId, teams, config);
  if (!team) return null;
  plans.data = (plans.data ?? []).filter((row) => row.id).slice(0, PCO_ROSTER_PLAN_COUNT);

  const planIds = plans.data.map((row) => String(row.id));
  if (planId && !planIds.includes(planId)) {
    // Not one of the next plans: no person reads; buildTeamRoster says not_found.
    return {
      team,
      raw: { plans, planMembers: {}, assignments: { data: [] }, people: null, blockouts: {}, pastSchedules: {} },
    };
  }
  const [assignments, ...memberLists] = await Promise.all([
    pcoGetAll(
      `${PCO_SERVICES}/teams/${encodeURIComponent(team.pcoTeamId)}/person_team_position_assignments?include=person,team_position&per_page=100`,
      auth,
      full
    ),
    ...planIds.map((id) => pcoGetAll(`${st}/plans/${encodeURIComponent(id)}/team_members?per_page=100`, auth, full)),
  ]);
  const planMembers: Record<string, ListBody> = {};
  planIds.forEach((id, index) => (planMembers[id] = memberLists[index]));

  const personIds = new Set<string>();
  for (const row of assignments.data ?? []) {
    const id = relId(row, "person");
    if (id) personIds.add(id);
  }
  const selected = planId ?? planIds[0];
  for (const row of planMembers[selected]?.data ?? []) {
    if (relId(row, "team") !== team.pcoTeamId) continue;
    const personId = relId(row, "person");
    if (personId) personIds.add(personId);
  }
  const ids = [...personIds].filter((id) => /^\d+$/.test(id));

  let people: ListBody | null = { data: [], included: [] };
  for (let i = 0; i < ids.length && people; i += PEOPLE_BATCH) {
    const chunk = ids.slice(i, i + PEOPLE_BATCH);
    const body = await orNull(
      pcoGetAll(
        `${PCO_PEOPLE}/people?where[id]=${chunk.join(",")}&include=emails,phone_numbers&per_page=${PEOPLE_BATCH}`,
        auth,
        full,
        PCO_PEOPLE
      )
    );
    if (!body) people = null;
    else {
      people.data!.push(...(body.data ?? []));
      people.included!.push(...(body.included ?? []));
    }
  }

  const blockouts: Record<string, ListBody | null> = {};
  const pastSchedules: Record<string, ListBody | null> = {};
  await mapLimit(ids, PER_PERSON_CONCURRENCY, async (id) => {
    const person = `${PCO_SERVICES}/people/${encodeURIComponent(id)}`;
    [blockouts[id], pastSchedules[id]] = await Promise.all([
      orNull(pcoGet(`${person}/blockouts?filter=future&per_page=25`, auth, full)),
      orNull(pcoGet(`${person}/schedules?filter=past&where[team_id]=${encodeURIComponent(team.pcoTeamId)}&per_page=25`, auth, full)),
    ]);
  });

  return { team, raw: { plans, planMembers, assignments, people, blockouts, pastSchedules } };
}

// --- cached, gated loader -----------------------------------------------------

const cache = new Map<string, { expires: number; roster: PcoSundayRoster }>();
const inflight = new Map<string, Promise<PcoSundayRoster>>();

/** Test hook. */
export function resetPcoRosterCache(): void {
  cache.clear();
  inflight.clear();
}

export type LoadRosterOptions = PcoServicesDeps & {
  config?: PcoSundaysConfig;
  /** Override isPcoSundaysEnabled(options.env). Tests only. */
  enabled?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  configDb?: any;
};

const TEAM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PLAN_ID = /^\d{1,20}$/;

async function readRoster(teamId: string, planId: string | null, options: LoadRosterOptions): Promise<PcoSundayRoster> {
  const enabled = options.enabled ?? isPcoSundaysEnabled(options.env);
  if (!enabled) return emptyRoster("disabled");
  const auth = pcoBasicAuth(options.env ?? process.env);
  if (!auth) {
    console.error("[missio-pco-roster] PCO_SUNDAYS_ENABLED is on but PCO_APP_ID or PCO_SECRET is missing");
    return emptyRoster("not_configured");
  }
  const config = options.config ?? (await loadPcoSundaysConfig(options.configDb));
  if (!config) return emptyRoster("unavailable");
  const clock = options.clock ?? realClock;
  const key = `${config.serviceTypeId}:${teamId}:${planId ?? ""}:${JSON.stringify(config.teams)}`;
  const hit = cache.get(key);
  // Callers get their own copy: cached and shared in-flight rosters are never handed out by reference.
  if (hit && hit.expires > clock.now()) return structuredClone(hit.roster);
  const pending = inflight.get(key);
  if (pending) return structuredClone(await pending);

  const run = (async () => {
    try {
      const read = await fetchRosterRaw(config.serviceTypeId, teamId, config, auth, { ...options, clock }, planId);
      const fetchedAt = new Date(clock.now()).toISOString();
      const roster = read ? buildTeamRoster(read.raw, read.team, planId, fetchedAt) : emptyRoster("not_found", fetchedAt);
      const ttl = roster.partial ? PCO_SUNDAY_FAILURE_TTL_MS : PCO_SUNDAY_CACHE_TTL_MS;
      cache.set(key, { expires: clock.now() + ttl, roster });
      return roster;
    } catch (error) {
      if (!(error instanceof PcoServicesUnavailableError)) {
        console.error("[missio-pco-roster] unexpected error", error instanceof Error ? error.name : "unknown");
      }
      const roster = emptyRoster("unavailable");
      cache.set(key, { expires: clock.now() + PCO_SUNDAY_FAILURE_TTL_MS, roster });
      return roster;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, run);
  return structuredClone(await run);
}

/**
 * Roster for one Missio Sunday team, for active Missio pastors and team
 * leaders only (MISSIO_SUNDAY_ROSTER_ROLES). Checks the caller's role
 * (has_org_role) and users.is_active before any PCO read: signed-out callers
 * get a 401 response, other roles and deactivated accounts a 403. teamId is a
 * PCO team id on the service type or a Hub team id from the config; planId,
 * when given, must be one of the next PCO_ROSTER_PLAN_COUNT plans.
 */
export async function loadMissioSundayTeamRoster(
  input: { teamId: string; planId?: string | null },
  options: LoadRosterOptions = {}
): Promise<{ response: NextResponse } | { roster: PcoSundayRoster }> {
  const auth = await requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAY_ROSTER_ROLES);
  if ("response" in auth) return { response: auth.response };
  // has_org_role doesn't look at users.is_active; a deactivated leader is refused here.
  if (!(await accountIsActive(auth.supabase, auth.user.id))) {
    return {
      response: NextResponse.json(
        { error: "Not authorized", code: "forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } }
      ),
    };
  }
  const teamId = String(input.teamId ?? "").trim();
  const planId = input.planId ? String(input.planId).trim() : null;
  if (!TEAM_ID.test(teamId) || (planId !== null && !PLAN_ID.test(planId))) {
    return { roster: emptyRoster("not_found") };
  }
  return { roster: await readRoster(teamId, planId, options) };
}
