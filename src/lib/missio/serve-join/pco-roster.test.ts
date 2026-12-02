import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));

const access = vi.hoisted(() => ({
  result: null as unknown,
  calls: [] as Array<{ slug: string; roles?: readonly string[] }>,
}));
const active = vi.hoisted(() => ({ value: true, calls: [] as string[] }));
vi.mock("@/lib/auth/grant-scope", () => ({
  accountIsActive: vi.fn(async (_client: unknown, userId: string) => {
    active.calls.push(userId);
    return active.value;
  }),
}));
vi.mock("@/lib/missio/access", () => ({
  MISSIO_SLUG: "missio",
  requireOrgRole: vi.fn(async (slug: string, roles?: readonly string[]) => {
    access.calls.push({ slug, roles });
    return access.result;
  }),
}));

import {
  MISSIO_SUNDAY_ROSTER_ROLES,
  buildTeamRoster,
  loadMissioSundayTeamRoster,
  resetPcoRosterCache,
  resolveRosterTeam,
  toE164,
  type PcoRosterRaw,
} from "./pco-roster";
import { DEFAULT_PCO_SUNDAYS_CONFIG, PcoRateLimiter, buildSundayPlan, type PcoServicesRaw } from "./pco-services";
import { PCO_ROSTER_FIXTURE_ASSIGNMENTS, PCO_ROSTER_FIXTURE_PLAN_MEMBERS } from "./pco-roster.fixtures";
import {
  PCO_FIXTURE_NEEDED_POSITIONS,
  PCO_FIXTURE_PLANS,
  PCO_FIXTURE_TEAMS,
  PCO_FIXTURE_TEAM_MEMBERS,
} from "./pco-services.fixtures";

const ENV = { PCO_APP_ID: "app-id-test", PCO_SECRET: "secret-test" };
const WORSHIP = "7652661";
const NEXT = "93665456";
const LATER = "93665457";

const PLANS = {
  data: [
    PCO_FIXTURE_PLANS.data[0],
    { type: "Plan", id: LATER, attributes: { title: null, series_title: "Advent", dates: "December 13, 2026", sort_date: "2026-12-13T07:30:00Z" } },
  ],
  included: PCO_FIXTURE_PLANS.included,
};

/** Volunteer 3 declined; Volunteer 99 is scheduled but not assigned to the team. */
const NEXT_MEMBERS = {
  data: [
    ...PCO_ROSTER_FIXTURE_PLAN_MEMBERS,
    {
      type: "PlanPerson",
      id: "pp-w-d",
      attributes: { name: "Volunteer 3", status: "D", team_position_name: "Vocal", decline_reason: "Travelling" },
      relationships: { team: { data: { type: "Team", id: WORSHIP } }, person: { data: { type: "Person", id: "900003" } } },
    },
    {
      type: "PlanPerson",
      id: "pp-w-x",
      attributes: { name: "Volunteer 99", status: "U", team_position_name: "Vocal", decline_reason: null },
      relationships: { team: { data: { type: "Team", id: WORSHIP } }, person: { data: { type: "Person", id: "900099" } } },
    },
    {
      type: "PlanPerson",
      id: "pp-other-team",
      attributes: { name: "Volunteer 50", status: "C", team_position_name: "Sound", decline_reason: null },
      relationships: { team: { data: { type: "Team", id: "7652627" } }, person: { data: { type: "Person", id: "900050" } } },
    },
  ],
};
const LATER_MEMBERS = {
  data: [
    {
      type: "PlanPerson",
      id: "pp-l1",
      attributes: { name: "Volunteer 4", status: "U", team_position_name: "Vocal" },
      relationships: { team: { data: { type: "Team", id: WORSHIP } }, person: { data: { type: "Person", id: "900004" } } },
    },
  ],
};

const PEOPLE = {
  data: [
    {
      type: "Person",
      id: "900001",
      relationships: {
        emails: { data: [{ type: "Email", id: "e1" }, { type: "Email", id: "e2" }] },
        phone_numbers: { data: [{ type: "PhoneNumber", id: "ph1" }] },
      },
    },
    { type: "Person", id: "900099", attributes: { name: "Volunteer 99" }, relationships: { emails: { data: [{ type: "Email", id: "e3" }] } } },
  ],
  included: [
    { type: "Email", id: "e1", attributes: { address: "v1-old@example.org", primary: false } },
    { type: "Email", id: "e2", attributes: { address: "v1@example.org", primary: true } },
    { type: "Email", id: "e3", attributes: { address: "blocked@example.org", primary: true, blocked: true } },
    { type: "PhoneNumber", id: "ph1", attributes: { e164: "+27000000001", number: "000 000 0001", primary: true } },
  ],
};

function raw(overrides: Partial<PcoRosterRaw> = {}): PcoRosterRaw {
  return {
    plans: PLANS,
    planMembers: { [NEXT]: NEXT_MEMBERS, [LATER]: LATER_MEMBERS },
    assignments: PCO_ROSTER_FIXTURE_ASSIGNMENTS,
    people: PEOPLE,
    blockouts: new Proxy({} as Record<string, unknown>, { get: (_t, id) => (id === "900001" ? BLOCKOUTS : { data: [] }) }) as PcoRosterRaw["blockouts"],
    pastSchedules: new Proxy({} as Record<string, unknown>, { get: (_t, id) => (id === "900002" ? PAST : { data: [] }) }) as PcoRosterRaw["pastSchedules"],
    ...overrides,
  };
}

const BLOCKOUTS = {
  data: [
    { type: "Blockout", id: "b2", attributes: { starts_at: "2026-12-20T00:00:00Z", ends_at: "2026-12-27T00:00:00Z", reason: null, repeat_frequency: "no_repeat" } },
    { type: "Blockout", id: "b1", attributes: { starts_at: "2026-12-13T00:00:00Z", ends_at: "2026-12-14T00:00:00Z", reason: "Family", repeat_frequency: "every_1" } },
  ],
};
const PAST = {
  data: [
    { type: "Schedule", id: "s1", attributes: { status: "C", sort_date: "2026-11-01T07:30:00Z" }, relationships: { team: { data: { type: "Team", id: WORSHIP } } } },
    { type: "Schedule", id: "s2", attributes: { status: "D", sort_date: "2026-11-22T07:30:00Z" }, relationships: { team: { data: { type: "Team", id: WORSHIP } } } },
    { type: "Schedule", id: "s3", attributes: { status: "C", sort_date: "2026-11-15T07:30:00Z" }, relationships: { team: { data: { type: "Team", id: "7652627" } } } },
  ],
};

const WORSHIP_TEAM = { pcoTeamId: WORSHIP, name: "Worship Team", hubTeamId: null, isPublic: false, publicKey: null };
const FETCHED = "2026-11-30T19:00:00.000Z";

function fakeClock(start = Date.parse(FETCHED)) {
  let t = start;
  return { now: () => t, sleep: vi.fn(async (ms: number) => void (t += ms)), advance: (ms: number) => void (t += ms) };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function rosterFetch(fail: { people?: boolean; blockouts?: boolean; plans?: boolean } = {}) {
  const calls: string[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    expect(init?.method).toBe("GET");
    const path = new URL(url).pathname;
    if (path.endsWith("/plans")) return fail.plans ? json({}, 503) : json(PLANS);
    if (path.endsWith("/teams")) return json(PCO_FIXTURE_TEAMS);
    if (path.endsWith(`/plans/${NEXT}/team_members`)) return json(NEXT_MEMBERS);
    if (path.endsWith(`/plans/${LATER}/team_members`)) return json(LATER_MEMBERS);
    if (path.endsWith("/person_team_position_assignments")) return json(PCO_ROSTER_FIXTURE_ASSIGNMENTS);
    if (path === "/people/v2/people") return fail.people ? json({}, 500) : json(PEOPLE);
    if (path.endsWith("/blockouts")) return fail.blockouts ? json({}, 500) : json(path.includes("/900001/") ? BLOCKOUTS : { data: [] });
    if (path.endsWith("/schedules")) return json(path.includes("/900002/") ? PAST : { data: [] });
    return json({}, 404);
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const PASTOR_ACCESS = { user: { id: "u1" }, orgId: "o1", roles: ["pastor"], supabase: {} };
const opts = (extra: Record<string, unknown> = {}) => ({
  enabled: true,
  env: ENV,
  config: DEFAULT_PCO_SUNDAYS_CONFIG,
  limiter: new PcoRateLimiter({ now: () => 0, sleep: async () => {} }, 1000),
  ...extra,
});

beforeEach(() => {
  resetPcoRosterCache();
  access.result = PASTOR_ACCESS;
  access.calls = [];
  active.value = true;
  active.calls = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("buildTeamRoster", () => {
  const roster = buildTeamRoster(raw(), WORSHIP_TEAM, null, FETCHED);
  const byName = (name: string) => roster.members.find((m) => m.name === name)!;

  it("lists every team member, plus anyone scheduled on the selected plan", () => {
    expect(roster.status).toBe("ok");
    expect(roster.plan?.id).toBe(NEXT);
    // 16 assigned + Volunteer 99 (scheduled, not assigned); other teams excluded.
    expect(roster.members).toHaveLength(17);
    expect(roster.members.some((m) => m.name === "Volunteer 50")).toBe(false);
  });

  it("gives each member their team positions and selected-plan status", () => {
    expect(byName("Volunteer 6").positions.length).toBeGreaterThan(1);
    expect(byName("Volunteer 5").selectedPlan).toEqual({ status: "confirmed", positions: ["MD", "Piano"], declineReason: null });
    expect(byName("Volunteer 11").selectedPlan.status).toBe("pending");
    expect(byName("Volunteer 3").selectedPlan).toEqual({ status: "declined", positions: ["Vocal"], declineReason: "Travelling" });
    expect(byName("Volunteer 16").selectedPlan.status).toBe("not_scheduled");
  });

  it("sorts confirmed, pending, declined, then not scheduled, then by name", () => {
    const order = { confirmed: 0, pending: 1, declined: 2, not_scheduled: 3 };
    const ranks = roster.members.map((m) => order[m.selectedPlan.status]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(roster.members[0].selectedPlan.status).toBe("confirmed");
  });

  it("picks the primary unblocked email and phone", () => {
    expect(byName("Volunteer 1").email).toBe("v1@example.org");
    expect(byName("Volunteer 1").phone).toBe("+27000000001");
    expect(byName("Volunteer 1").phoneE164).toBe("+27000000001");
    expect(byName("Volunteer 99").email).toBeNull();
    expect(byName("Volunteer 99").phoneE164).toBeNull();
    expect(byName("Volunteer 2").email).toBeNull();
  });

  it("keeps an unparseable number for display only, with no E.164", () => {
    const people = {
      ...PEOPLE,
      included: PEOPLE.included.map((row) =>
        row.id === "ph1" ? { type: "PhoneNumber", id: "ph1", attributes: { number: "ext 12 (office)", primary: true } } : row
      ),
    };
    const out = buildTeamRoster(raw({ people }), WORSHIP_TEAM, null, FETCHED);
    expect(out.status).toBe("ok");
    const v1 = out.members.find((m) => m.name === "Volunteer 1")!;
    expect(v1.phone).toBe("ext 12 (office)");
    expect(v1.phoneE164).toBeNull();
    for (const m of out.members) {
      if (m.phoneE164 !== null) expect(m.phoneE164).toMatch(/^\+[1-9]\d{7,14}$/);
    }
  });

  it("keeps future blockouts earliest first, with repeats flagged", () => {
    expect(byName("Volunteer 1").blockouts).toEqual([
      { startsAt: "2026-12-13T00:00:00Z", endsAt: "2026-12-14T00:00:00Z", reason: "Family", repeats: true },
      { startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-27T00:00:00Z", reason: null, repeats: false },
    ]);
    expect(byName("Volunteer 7").blockouts).toEqual([]);
  });

  it("takes last served from confirmed past schedules on this team only", () => {
    expect(byName("Volunteer 2").lastServedAt).toBe("2026-11-01T07:30:00Z");
    expect(byName("Volunteer 7").lastServedAt).toBeNull();
  });

  it("shows status for each of the next plans, in order", () => {
    expect(roster.plans.map((p) => p.id)).toEqual([NEXT, LATER]);
    expect(byName("Volunteer 4").upcoming).toEqual([
      { planId: NEXT, sortDate: "2026-12-06T09:30:00Z", status: "not_scheduled" },
      { planId: LATER, sortDate: "2026-12-13T07:30:00Z", status: "pending" },
    ]);
  });

  it("exposes plan title, series title and service times", () => {
    expect(roster.plans[1].seriesTitle).toBe("Advent");
    expect(roster.plan?.title).toBe("BIG CHURCH DECEMBER");
    expect(roster.plan?.serviceTimes.map((t) => t.kind)).toEqual(["other", "rehearsal", "service"]);
  });

  it("uses a selected later plan", () => {
    const later = buildTeamRoster(raw(), WORSHIP_TEAM, LATER, FETCHED);
    expect(later.plan?.id).toBe(LATER);
    expect(later.members.find((m) => m.name === "Volunteer 4")?.selectedPlan.status).toBe("pending");
    expect(later.members.some((m) => m.name === "Volunteer 99")).toBe(false);
  });

  it("is not_found for a plan outside the next plans", () => {
    expect(buildTeamRoster(raw(), WORSHIP_TEAM, "1", FETCHED).status).toBe("not_found");
  });

  it("marks partial and null extras when reads failed", () => {
    const out = buildTeamRoster(raw({ people: null, blockouts: {}, pastSchedules: {} }), WORSHIP_TEAM, null, FETCHED);
    expect(out.partial).toBe(true);
    expect(out.members[0].blockouts).toBeNull();
    expect(out.members[0].email).toBeNull();
  });

  it("returns no_upcoming_plan with the team still listed when PCO has no future plan", () => {
    const out = buildTeamRoster(raw({ plans: { data: [] } }), WORSHIP_TEAM, null, FETCHED);
    expect(out.status).toBe("no_upcoming_plan");
    expect(out.members).toHaveLength(16);
    expect(out.members.every((m) => m.selectedPlan.status === "not_scheduled" && m.upcoming.length === 0)).toBe(true);
  });
});

describe("resolveRosterTeam", () => {
  it("accepts a PCO team id on the service type or a mapped Hub team id", () => {
    expect(resolveRosterTeam(WORSHIP, PCO_FIXTURE_TEAMS, DEFAULT_PCO_SUNDAYS_CONFIG)?.name).toBe("Worship Team");
    expect(resolveRosterTeam("tech-team", PCO_FIXTURE_TEAMS, DEFAULT_PCO_SUNDAYS_CONFIG)?.pcoTeamId).toBe("7652627");
  });
  it("refuses teams outside the service type", () => {
    expect(resolveRosterTeam("1234", PCO_FIXTURE_TEAMS, DEFAULT_PCO_SUNDAYS_CONFIG)).toBeNull();
    expect(resolveRosterTeam("kids-church", PCO_FIXTURE_TEAMS, DEFAULT_PCO_SUNDAYS_CONFIG)).toBeNull();
  });
});

describe("loadMissioSundayTeamRoster role gate", () => {
  it("is pastors and team leaders only (Jack, 30 Nov 2026)", () => {
    expect([...MISSIO_SUNDAY_ROSTER_ROLES]).toEqual(["pastor", "team_leader"]);
    for (const role of ["coach", "house_church_leader", "finance", "admin"]) {
      expect((MISSIO_SUNDAY_ROSTER_ROLES as readonly string[]).includes(role)).toBe(false);
    }
  });

  it("refuses a deactivated account with 403 and makes no PCO request", async () => {
    access.result = { user: { id: "u-off" }, orgId: "o1", roles: ["team_leader"], supabase: {} };
    active.value = false;
    const { impl, calls } = rosterFetch();
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl }));
    expect("response" in out && out.response.status).toBe(403);
    expect("response" in out && out.response.headers.get("cache-control")).toBe("private, no-store");
    expect(active.calls).toEqual(["u-off"]);
    expect(calls).toHaveLength(0);
  });

  it("lets an active team leader read the roster", async () => {
    access.result = { user: { id: "u-tl" }, orgId: "o1", roles: ["team_leader"], supabase: {} };
    const { impl } = rosterFetch();
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl }));
    expect("roster" in out && out.roster.status).toBe("ok");
    expect(active.calls).toEqual(["u-tl"]);
  });

  it("returns the 401 for signed-out callers and makes no PCO request", async () => {
    access.result = { response: NextResponse.json({ code: "unauthenticated" }, { status: 401 }) };
    const { impl, calls } = rosterFetch();
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl }));
    expect("response" in out && out.response.status).toBe(401);
    expect(calls).toHaveLength(0);
    expect(access.calls[0]).toEqual({ slug: "missio", roles: MISSIO_SUNDAY_ROSTER_ROLES });
  });

  it("returns the 403 for other roles and makes no PCO request", async () => {
    access.result = { response: NextResponse.json({ code: "forbidden" }, { status: 403 }) };
    const { impl, calls } = rosterFetch();
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl }));
    expect("response" in out && out.response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe("loadMissioSundayTeamRoster", () => {
  it("is disabled by default", async () => {
    const { impl, calls } = rosterFetch();
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, { env: ENV, fetchImpl: impl });
    expect("roster" in out && out.roster.status).toBe("disabled");
    expect(calls).toHaveLength(0);
  });

  it("turns on when the injected env is the exact string 'true', and stays off for other values", async () => {
    const on = rosterFetch();
    const enabled = await loadMissioSundayTeamRoster(
      { teamId: WORSHIP },
      opts({ enabled: undefined, env: { ...ENV, PCO_SUNDAYS_ENABLED: "true" }, fetchImpl: on.impl, clock: fakeClock() }),
    );
    expect("roster" in enabled && enabled.roster.status).toBe("ok");
    expect(on.calls.length).toBeGreaterThan(0);

    for (const value of [undefined, "1", "TRUE", " true", "false"]) {
      const { impl, calls } = rosterFetch();
      const env = value === undefined ? { ...ENV } : { ...ENV, PCO_SUNDAYS_ENABLED: value };
      const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, { env, fetchImpl: impl });
      expect("roster" in out && out.roster.status, String(value)).toBe("disabled");
      expect(calls).toHaveLength(0);
    }

    const forcedOff = rosterFetch();
    const out = await loadMissioSundayTeamRoster(
      { teamId: WORSHIP },
      opts({ enabled: false, env: { ...ENV, PCO_SUNDAYS_ENABLED: "true" }, fetchImpl: forcedOff.impl }),
    );
    expect("roster" in out && out.roster.status).toBe("disabled");
    expect(forcedOff.calls).toHaveLength(0);
  });

  it("reads PCO with GETs only, batches People, and builds the roster", async () => {
    const { impl, calls } = rosterFetch();
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl, clock: fakeClock() }));
    if (!("roster" in out)) throw new Error("expected roster");
    expect(out.roster.status).toBe("ok");
    expect(out.roster.members).toHaveLength(17);
    expect(out.roster.partial).toBe(false);
    const peopleCalls = calls.filter((u) => new URL(u).pathname === "/people/v2/people");
    expect(peopleCalls).toHaveLength(1);
    expect(decodeURIComponent(peopleCalls[0])).toContain("where[id]=");
    expect(peopleCalls[0]).toContain("include=emails,phone_numbers");
    // 2 + 1 + 2 plans + 1 People + 2 per person (17)
    expect(calls).toHaveLength(6 + 17 * 2);
    expect(calls.every((u) => new URL(u).origin === "https://api.planningcenteronline.com")).toBe(true);
  });

  it("caches per team and plan", async () => {
    const { impl, calls } = rosterFetch();
    const clock = fakeClock();
    await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl, clock }));
    const n = calls.length;
    await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl, clock }));
    expect(calls).toHaveLength(n);
    await loadMissioSundayTeamRoster({ teamId: WORSHIP, planId: LATER }, opts({ fetchImpl: impl, clock }));
    expect(calls.length).toBeGreaterThan(n);
  });

  it("degrades to partial when People or blockouts fail", async () => {
    const { impl } = rosterFetch({ people: true, blockouts: true });
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl, clock: fakeClock() }));
    if (!("roster" in out)) throw new Error("expected roster");
    expect(out.roster.status).toBe("ok");
    expect(out.roster.partial).toBe(true);
    expect(out.roster.members.every((m) => m.email === null && m.blockouts === null)).toBe(true);
  });

  it("fails safe to unavailable when the core reads fail", async () => {
    const { impl } = rosterFetch({ plans: true });
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl, clock: fakeClock() }));
    expect("roster" in out && out.roster.status).toBe("unavailable");
  });

  it("is not_found for unknown teams, bad ids and plans outside the next plans, without person reads", async () => {
    const { impl, calls } = rosterFetch();
    const clock = fakeClock();
    const a = await loadMissioSundayTeamRoster({ teamId: "999" }, opts({ fetchImpl: impl, clock }));
    expect("roster" in a && a.roster.status).toBe("not_found");
    const b = await loadMissioSundayTeamRoster({ teamId: "../x" }, opts({ fetchImpl: impl, clock }));
    expect("roster" in b && b.roster.status).toBe("not_found");
    const c = await loadMissioSundayTeamRoster({ teamId: WORSHIP, planId: "1" }, opts({ fetchImpl: impl, clock }));
    expect("roster" in c && c.roster.status).toBe("not_found");
    expect(calls.some((u) => u.includes("/people/"))).toBe(false);
  });
});

describe("public plan summary stays count-only", () => {
  it("adds service times but no person fields", () => {
    const summary: PcoServicesRaw = {
      plans: PCO_FIXTURE_PLANS,
      teams: PCO_FIXTURE_TEAMS,
      teamMembers: PCO_FIXTURE_TEAM_MEMBERS,
      neededPositions: PCO_FIXTURE_NEEDED_POSITIONS,
    };
    const out = buildSundayPlan(summary, DEFAULT_PCO_SUNDAYS_CONFIG, FETCHED);
    expect(out.plan?.serviceTimes).toHaveLength(3);
    const text = JSON.stringify(out);
    for (const word of ["pcoPersonId", "email", "phone", "blockout", "decline_reason", "Volunteer"]) expect(text).not.toContain(word);
  });
});

describe("before-flag-on fixes (Review 593240dd)", () => {
  it("carries the public serve-form key on the roster team", () => {
    expect(resolveRosterTeam("tech-team", PCO_FIXTURE_TEAMS, DEFAULT_PCO_SUNDAYS_CONFIG)?.publicKey).toBe("tech");
    expect(resolveRosterTeam(WORSHIP, PCO_FIXTURE_TEAMS, DEFAULT_PCO_SUNDAYS_CONFIG)?.publicKey).toBeNull();
  });

  it("resolves only the first of two same-name PCO teams to a Hub team id", () => {
    const teams = {
      data: [
        { type: "Team", id: "1", attributes: { name: "Ushers (Team 1)" } },
        { type: "Team", id: "2", attributes: { name: "Ushers (Leaders only)" } },
      ],
    };
    expect(resolveRosterTeam("welcoming", teams, DEFAULT_PCO_SUNDAYS_CONFIG)?.pcoTeamId).toBe("1");
    expect(resolveRosterTeam("2", teams, DEFAULT_PCO_SUNDAYS_CONFIG)).toMatchObject({ hubTeamId: null, isPublic: false, publicKey: null });
  });

  it("hands each caller its own roster copy", async () => {
    const { impl, calls } = rosterFetch();
    const o = opts({ fetchImpl: impl, clock: fakeClock() });
    const a = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, o);
    if (!("roster" in a)) throw new Error("expected roster");
    const n = a.roster.members.length;
    a.roster.members.length = 0;
    const b = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, o);
    if (!("roster" in b)) throw new Error("expected roster");
    expect(b.roster.members).toHaveLength(n);
    const before = calls.length;
    const [c, d] = await Promise.all([
      loadMissioSundayTeamRoster({ teamId: WORSHIP, planId: LATER }, o),
      loadMissioSundayTeamRoster({ teamId: WORSHIP, planId: LATER }, o),
    ]);
    expect(c).toEqual(d);
    expect(c).not.toBe(d);
    expect(calls.length).toBeGreaterThan(before);
  });

  it("is unavailable, with no PCO reads, when the config read fails", async () => {
    const { impl, calls } = rosterFetch();
    const missing = { data: null, error: { code: "08006" } };
    const configDb = {
      from: (t: string) =>
        t === "missio_pco_config"
          ? { select: () => ({ limit: () => ({ maybeSingle: async () => missing }) }) }
          : { select: () => ({ order: async () => missing }) },
    };
    const out = await loadMissioSundayTeamRoster({ teamId: WORSHIP }, opts({ fetchImpl: impl, clock: fakeClock(), config: undefined, configDb }));
    if (!("roster" in out)) throw new Error("expected roster");
    expect(out.roster).toMatchObject({ status: "unavailable", team: null, members: [] });
    expect(calls).toHaveLength(0);
  });

  it("normalises phones to E.164 when PCO has no e164", () => {
    expect(toE164("+27 82 123 4567")).toBe("+27821234567");
    expect(toE164("082 123 4567")).toBe("+27821234567");
    expect(toE164("(082) 123-4567")).toBe("+27821234567");
    expect(toE164("27821234567")).toBe("+27821234567");
    expect(toE164("+1 (555) 010-0000")).toBe("+15550100000");
    expect(toE164("12345")).toBeNull();
    expect(toE164(null)).toBeNull();
  });
});
