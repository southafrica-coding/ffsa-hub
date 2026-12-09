import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Default service-role client: the config tables don't exist yet (460 unapplied),
// so loads without a config use the code default, as in prod today.
vi.mock("@/lib/supabase/admin", () => {
  const missing = { data: null, error: { code: "PGRST205" } };
  return {
    createAdminClient: () => ({
      from: (table: string) =>
        table === "missio_pco_config"
          ? { select: () => ({ limit: () => ({ maybeSingle: async () => missing }) }) }
          : { select: () => ({ order: async () => missing }) },
    }),
  };
});

import {
  DEFAULT_PCO_SUNDAYS_CONFIG,
  PCO_MAX_WAIT_MS,
  PCO_RATE_MAX,
  PCO_SUNDAY_CACHE_TTL_MS,
  PCO_SUNDAY_FAILURE_TTL_MS,
  PcoRateLimiter,
  buildSundayPlan,
  loadMissioSundayPlan,
  loadPcoSundaysConfig,
  matchPcoTeamConfigs,
  normalizePcoTeamName,
  pcoPublicTeamKey,
  pcoSundaysConfigFromRows,
  resetPcoSundayCache,
  type PcoServicesRaw,
} from "./pco-services";
import {
  PCO_FIXTURE_NEEDED_POSITIONS,
  PCO_FIXTURE_PLANS,
  PCO_FIXTURE_TEAMS,
  PCO_FIXTURE_TEAM_MEMBERS,
} from "./pco-services.fixtures";

const ENV = { PCO_APP_ID: "app-id-test", PCO_SECRET: "secret-test" };
const RAW: PcoServicesRaw = {
  plans: PCO_FIXTURE_PLANS,
  teams: PCO_FIXTURE_TEAMS,
  teamMembers: PCO_FIXTURE_TEAM_MEMBERS,
  neededPositions: PCO_FIXTURE_NEEDED_POSITIONS,
};

function fakeClock(start = Date.parse("2026-11-30T19:00:00Z")) {
  let t = start;
  return {
    now: () => t,
    sleep: vi.fn(async (ms: number) => {
      t += ms;
    }),
    advance: (ms: number) => {
      t += ms;
    },
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** Routes the four Services GETs to fixtures; records every call. */
function pcoFetch(overrides: Partial<Record<"plans" | "teams" | "team_members" | "needed_positions", () => Response>> = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const path = new URL(url).pathname;
    if (path.endsWith("/plans")) return overrides.plans?.() ?? json(PCO_FIXTURE_PLANS);
    if (path.endsWith("/teams")) return overrides.teams?.() ?? json(PCO_FIXTURE_TEAMS);
    if (path.endsWith("/team_members")) return overrides.team_members?.() ?? json(PCO_FIXTURE_TEAM_MEMBERS);
    if (path.endsWith("/needed_positions")) return overrides.needed_positions?.() ?? json(PCO_FIXTURE_NEEDED_POSITIONS);
    return json({}, 404);
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

beforeEach(() => {
  resetPcoSundayCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("normalizePcoTeamName", () => {
  it("matches the 460 SQL normaliser on U+FEFF (kept) and U+0085 (whitespace)", () => {
    expect(normalizePcoTeamName("\uFEFFUshers")).toBe("\uFEFFushers");
    expect(normalizePcoTeamName("Kids\uFEFFChurch")).toBe("kids\uFEFFchurch");
    expect(normalizePcoTeamName("Ushers\uFEFF")).toBe("ushers\uFEFF");
    expect(normalizePcoTeamName("Ushers\uFEFF(Team 2)")).toBe("ushers\uFEFF");
    expect(normalizePcoTeamName("Ushers (Team 2)\uFEFF")).toBe("ushers (team 2)\uFEFF");
    expect(normalizePcoTeamName("Ushers\uFEFF (Team 2)")).toBe("ushers\uFEFF");
    expect(normalizePcoTeamName("\uFEFF")).toBe("\uFEFF");
    expect(normalizePcoTeamName("\tUshers (Team 1)\t")).toBe("ushers");
    expect(normalizePcoTeamName("(Team 1)")).toBe("");
    expect(normalizePcoTeamName("Kids\u0085Church")).toBe("kids church");
    expect(normalizePcoTeamName("Ushers\u0085(Team 2)")).toBe("ushers");
    expect(normalizePcoTeamName("\u0085 Welcome\u00a0Team\t")).toBe("welcome team");
  });
  it("ignores case, extra spaces and a trailing (...) suffix", () => {
    expect(normalizePcoTeamName("Setup/Teardown Team (Team 1)")).toBe("setup/teardown team");
    expect(normalizePcoTeamName("  Audio/Visual ")).toBe("audio/visual");
    expect(normalizePcoTeamName("Kids   Church")).toBe("kids church");
  });
});

describe("buildSundayPlan (real Missio Sunday shape)", () => {
  const result = buildSundayPlan(RAW, DEFAULT_PCO_SUNDAYS_CONFIG, "2026-11-30T19:00:00.000Z");
  const team = (name: string) => result.teams.find((t) => t.name === name)!;

  it("reads the next plan", () => {
    expect(result.status).toBe("ok");
    expect(result.serviceTypeId).toBe("1846441");
    expect(result.plan).toEqual({
      id: "93665456",
      title: "BIG CHURCH DECEMBER",
      seriesTitle: null,
      dates: "December 6, 2026",
      sortDate: "2026-12-06T09:30:00Z",
      serviceTimes: [
        { kind: "other", name: "Setup", startsAt: "2026-12-05T12:00:00Z", endsAt: "2026-12-05T13:30:00Z" },
        { kind: "rehearsal", name: null, startsAt: "2026-12-05T13:30:00Z", endsAt: "2026-12-05T15:00:00Z" },
        { kind: "service", name: null, startsAt: "2026-12-06T07:30:00Z", endsAt: "2026-12-06T09:30:00Z" },
      ],
    });
  });

  it("ignores plan times that belong to another plan", () => {
    const other = buildSundayPlan(
      { ...RAW, plans: { ...PCO_FIXTURE_PLANS, data: [{ ...PCO_FIXTURE_PLANS.data[0], relationships: { plan_times: { data: [] } } }] } },
      DEFAULT_PCO_SUNDAYS_CONFIG,
      "2026-11-30T19:00:00.000Z"
    );
    expect(other.plan?.serviceTimes).toEqual([]);
  });

  it("maps Hub form teams to PCO teams by name", () => {
    expect(team("Audio/Visual").hubTeamId).toBe("tech-team");
    expect(team("Setup/Teardown Team (Team 1)").hubTeamId).toBe("setup-and-set-down");
    expect(team("Intercession").hubTeamId).toBe("intercession");
    expect(team("Hospitality").hubTeamId).toBe("hospitality");
    expect(result.unmatchedHubTeamIds).toEqual(["welcoming", "kids-church"]);
  });

  it("keeps Worship Team, Service Leaders and unconfigured teams off public surfaces", () => {
    expect(team("Worship Team")).toMatchObject({ hubTeamId: null, isPublic: false });
    expect(team("Service Leaders")).toMatchObject({ hubTeamId: null, isPublic: false });
    expect(team("Host")).toMatchObject({ hubTeamId: null, isPublic: false });
    expect(team("Audio/Visual").isPublic).toBe(true);
  });

  it("orders configured teams by config order, then the rest by name", () => {
    expect(result.teams.map((t) => t.name)).toEqual([
      "Audio/Visual",
      "Setup/Teardown Team (Team 1)",
      "Intercession",
      "Hospitality",
      "Worship Team",
      "Service Leaders",
      "Host",
    ]);
  });

  it("counts confirmed, pending, declined and still-needed per position", () => {
    const av = team("Audio/Visual");
    expect(av.positions.map((p) => p.name)).toEqual(["FOH", "Livestream", "Slides"]);
    expect(av.positions.find((p) => p.name === "FOH")).toEqual({
      name: "FOH",
      confirmed: 1,
      pending: 0,
      declined: 0,
      stillNeeded: 0,
      slots: 1,
    });
    expect(av).toMatchObject({ confirmed: 2, pending: 0, declined: 0, stillNeeded: 0, slots: 2 });

    const worship = team("Worship Team");
    expect(worship.positions.find((p) => p.name === "Vocal")).toMatchObject({ confirmed: 2, stillNeeded: 1 });
    expect(worship).toMatchObject({ confirmed: 7, pending: 2, declined: 0, stillNeeded: 1, slots: 10 });

    expect(team("Intercession")).toMatchObject({ confirmed: 0, declined: 1, stillNeeded: 2, slots: 2 });
    expect(team("Hospitality")).toMatchObject({ confirmed: 0, stillNeeded: 1, slots: 1 });
    expect(team("Host")).toMatchObject({ declined: 1, stillNeeded: 1, slots: 1 });
  });

  it("never carries person names or ids", () => {
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/"person"|photo|notes|decline_reason|pp-\d/);
  });

  it("returns no_upcoming_plan when PCO lists no future plan", () => {
    const empty = buildSundayPlan({ ...RAW, plans: { data: [] } }, DEFAULT_PCO_SUNDAYS_CONFIG, "x");
    expect(empty).toMatchObject({ status: "no_upcoming_plan", plan: null, teams: [] });
  });

  it("lets a pinned PCO team id win over the name", () => {
    const pinned = buildSundayPlan(
      RAW,
      {
        serviceTypeId: "1846441",
        teams: [{ hubTeamId: "welcoming", pcoTeamName: "Ushers", pcoTeamId: "7652650", isPublic: true }],
      },
      "x"
    );
    expect(pinned.teams.find((t) => t.pcoTeamId === "7652650")).toMatchObject({ name: "Host", hubTeamId: "welcoming" });
    expect(pinned.unmatchedHubTeamIds).toEqual([]);
  });

  it("skips archived teams", () => {
    const teams = {
      ...PCO_FIXTURE_TEAMS,
      data: PCO_FIXTURE_TEAMS.data.map((t) =>
        t.attributes.name === "Host" ? { ...t, attributes: { ...t.attributes, archived_at: "2026-11-01T00:00:00Z" } } : t
      ),
    };
    const out = buildSundayPlan({ ...RAW, teams }, DEFAULT_PCO_SUNDAYS_CONFIG, "x");
    expect(out.teams.some((t) => t.name === "Host")).toBe(false);
  });
});

describe("loadMissioSundayPlan", () => {
  it("is disabled by default and makes no request", async () => {
    const { impl } = pcoFetch();
    const out = await loadMissioSundayPlan({ fetchImpl: impl, env: ENV });
    expect(out).toMatchObject({ status: "disabled", plan: null, teams: [] });
    expect(impl).not.toHaveBeenCalled();
  });

  it("turns on when the injected env is the exact string 'true', and stays off for other values", async () => {
    const clock = fakeClock();
    const on = pcoFetch();
    const enabled = await loadMissioSundayPlan({
      fetchImpl: on.impl,
      env: { ...ENV, PCO_SUNDAYS_ENABLED: "true" },
      clock,
    });
    expect(enabled.status).toBe("ok");
    expect(on.impl).toHaveBeenCalled();

    for (const value of [undefined, "1", "TRUE", " true", "false"]) {
      const { impl } = pcoFetch();
      const env = value === undefined ? { ...ENV } : { ...ENV, PCO_SUNDAYS_ENABLED: value };
      const out = await loadMissioSundayPlan({ fetchImpl: impl, env });
      expect(out, String(value)).toMatchObject({ status: "disabled", plan: null, teams: [] });
      expect(impl).not.toHaveBeenCalled();
    }

    const forcedOff = pcoFetch();
    const out = await loadMissioSundayPlan({
      enabled: false,
      fetchImpl: forcedOff.impl,
      env: { ...ENV, PCO_SUNDAYS_ENABLED: "true" },
    });
    expect(out.status).toBe("disabled");
    expect(forcedOff.impl).not.toHaveBeenCalled();
  });

  it("fails safe to not_configured when credentials are missing", async () => {
    const { impl } = pcoFetch();
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: { PCO_APP_ID: "x" } });
    expect(out).toMatchObject({ status: "not_configured", plan: null, teams: [] });
    expect(impl).not.toHaveBeenCalled();
  });

  it("makes four GETs with Basic auth and builds the plan", async () => {
    const { impl, calls } = pcoFetch();
    const clock = fakeClock();
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock });
    expect(out.status).toBe("ok");
    expect(out.fetchedAt).toBe("2026-11-30T19:00:00.000Z");
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.init?.method).toBe("GET");
      expect(new URL(call.url).origin).toBe("https://api.planningcenteronline.com");
      expect((call.init?.headers as Record<string, string>).Authorization).toBe(
        `Basic ${Buffer.from("app-id-test:secret-test").toString("base64")}`
      );
    }
    expect(calls[0].url).toContain("/services/v2/service_types/1846441/plans?filter=future&order=sort_date&per_page=1&include=plan_times");
    expect(calls.map((c) => new URL(c.url).pathname).sort()).toEqual([
      "/services/v2/service_types/1846441/plans",
      "/services/v2/service_types/1846441/plans/93665456/needed_positions",
      "/services/v2/service_types/1846441/plans/93665456/team_members",
      "/services/v2/service_types/1846441/teams",
    ]);
  });

  it("stops after the plans call when there is no upcoming plan", async () => {
    const { impl, calls } = pcoFetch({ plans: () => json({ data: [] }) });
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock: fakeClock() });
    expect(out.status).toBe("no_upcoming_plan");
    expect(calls).toHaveLength(1);
  });

  it("caches a good read for the TTL and dedupes concurrent loads", async () => {
    const { impl, calls } = pcoFetch();
    const clock = fakeClock();
    const opts = { enabled: true, fetchImpl: impl, env: ENV, clock };
    const [a, b] = await Promise.all([loadMissioSundayPlan(opts), loadMissioSundayPlan(opts)]);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(calls).toHaveLength(4);
    clock.advance(PCO_SUNDAY_CACHE_TTL_MS - 1);
    await loadMissioSundayPlan(opts);
    expect(calls).toHaveLength(4);
    clock.advance(2);
    await loadMissioSundayPlan(opts);
    expect(calls).toHaveLength(8);
  });

  it("fails safe to unavailable on a PCO error and backs off before retrying", async () => {
    const { impl, calls } = pcoFetch({ plans: () => json({ errors: [] }, 500) });
    const clock = fakeClock();
    const opts = { enabled: true, fetchImpl: impl, env: ENV, clock };
    expect(await loadMissioSundayPlan(opts)).toMatchObject({ status: "unavailable", plan: null, teams: [] });
    await loadMissioSundayPlan(opts);
    expect(calls).toHaveLength(1);
    clock.advance(PCO_SUNDAY_FAILURE_TTL_MS + 1);
    await loadMissioSundayPlan(opts);
    expect(calls).toHaveLength(2);
  });

  it("fails safe on a network error without logging credentials", async () => {
    const impl = vi.fn(async () => {
      throw new TypeError("fetch failed app-id-test secret-test");
    }) as unknown as typeof fetch;
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock: fakeClock() });
    expect(out.status).toBe("unavailable");
    const logged = JSON.stringify((console.error as unknown as { mock: { calls: unknown[] } }).mock.calls);
    expect(logged).not.toContain("secret-test");
    expect(logged).not.toContain(Buffer.from("app-id-test:secret-test").toString("base64"));
  });

  it("waits out a short 429 Retry-After once, then succeeds", async () => {
    let first = true;
    const { impl, calls } = pcoFetch({
      plans: () => {
        if (first) {
          first = false;
          return json({}, 429, { "retry-after": "2" });
        }
        return json(PCO_FIXTURE_PLANS);
      },
    });
    const clock = fakeClock();
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock });
    expect(out.status).toBe("ok");
    expect(clock.sleep).toHaveBeenCalledWith(2000);
    expect(calls).toHaveLength(5);
  });

  it("gives up on a long 429 Retry-After instead of hanging the page", async () => {
    const { impl, calls } = pcoFetch({ plans: () => json({}, 429, { "retry-after": "20" }) });
    const clock = fakeClock();
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock });
    expect(out.status).toBe("unavailable");
    expect(clock.sleep).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("follows links.next pages on PCO only", async () => {
    const page1 = {
      data: PCO_FIXTURE_TEAM_MEMBERS.data.slice(0, 8),
      links: { next: "https://api.planningcenteronline.com/services/v2/service_types/1846441/plans/93665456/team_members?offset=8" },
    };
    const page2 = { data: PCO_FIXTURE_TEAM_MEMBERS.data.slice(8), links: { next: "https://evil.example/steal" } };
    let n = 0;
    const { impl, calls } = pcoFetch({ team_members: () => json(n++ === 0 ? page1 : page2) });
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock: fakeClock() });
    expect(out.teams.find((t) => t.name === "Worship Team")).toMatchObject({ confirmed: 7, pending: 2 });
    expect(calls.filter((c) => c.url.includes("team_members"))).toHaveLength(2);
    expect(calls.some((c) => c.url.includes("evil.example"))).toBe(false);
  });
});

describe("PcoRateLimiter", () => {
  it("allows PCO_RATE_MAX per window, then waits for the oldest slot", async () => {
    const clock = fakeClock();
    const limiter = new PcoRateLimiter(clock, 3, 1_000);
    await limiter.take();
    clock.advance(100);
    await limiter.take();
    await limiter.take();
    expect(clock.sleep).not.toHaveBeenCalled();
    await limiter.take();
    expect(clock.sleep).toHaveBeenCalledWith(900);
  });

  it("refuses rather than waiting longer than PCO_MAX_WAIT_MS", async () => {
    const clock = fakeClock();
    const limiter = new PcoRateLimiter(clock, 1, PCO_MAX_WAIT_MS + 10_000);
    await limiter.take();
    await expect(limiter.take()).rejects.toThrow(/unavailable/);
  });

  it("defaults below PCO's 100 per 20 seconds", () => {
    expect(PCO_RATE_MAX).toBeLessThan(100);
  });
});

describe("pcoSundaysConfigFromRows", () => {
  it("maps Hub Data rows, sorted by sort, dropping nameless rows", () => {
    expect(
      pcoSundaysConfigFromRows({ service_type_id: " 999 " }, [
        { hub_team_id: null, pco_team_name: "Worship Team", pco_team_id: null, is_public: false, sort: 2 },
        { hub_team_id: "tech-team", pco_team_name: " Audio/Visual ", pco_team_id: "7652627", is_public: true, sort: 1 },
        { hub_team_id: "x", pco_team_name: "  ", is_public: true, sort: 0 },
        { hub_team_id: "", pco_team_name: "Host", pco_team_id: "", is_public: null, sort: 2 },
      ])
    ).toEqual({
      serviceTypeId: "999",
      teams: [
        { hubTeamId: "tech-team", pcoTeamName: "Audio/Visual", pcoTeamId: "7652627", isPublic: true },
        { hubTeamId: null, pcoTeamName: "Worship Team", pcoTeamId: null, isPublic: false },
        { hubTeamId: null, pcoTeamName: "Host", pcoTeamId: null, isPublic: false },
      ],
    });
  });

  it("keeps the default service type without a config row", () => {
    expect(pcoSundaysConfigFromRows(null, []).serviceTypeId).toBe("1846441");
  });
});

describe("loadPcoSundaysConfig", () => {
  function fakeDb(config: { data: unknown; error: unknown }, teams: { data: unknown; error: unknown }) {
    const from = vi.fn((table: string) => {
      if (table === "missio_pco_config") {
        return { select: () => ({ limit: () => ({ maybeSingle: async () => config }) }) };
      }
      return { select: () => ({ order: async () => teams }) };
    });
    return { from };
  }

  it("reads both tables and maps them", async () => {
    const db = fakeDb(
      { data: { service_type_id: "1846441" }, error: null },
      { data: [{ hub_team_id: "hospitality", pco_team_name: "Hospitality", pco_team_id: null, is_public: true, sort: 0 }], error: null }
    );
    const config = await loadPcoSundaysConfig(db);
    expect(db.from).toHaveBeenCalledWith("missio_pco_config");
    expect(db.from).toHaveBeenCalledWith("missio_pco_team_map");
    expect(config?.teams).toEqual([{ hubTeamId: "hospitality", pcoTeamName: "Hospitality", pcoTeamId: null, isPublic: true }]);
  });

  it("uses the code default only while the tables don't exist", async () => {
    for (const code of ["42P01", "PGRST205"]) {
      const missing = fakeDb({ data: null, error: { code } }, { data: null, error: { code } });
      expect(await loadPcoSundaysConfig(missing)).toBe(DEFAULT_PCO_SUNDAYS_CONFIG);
    }
  });

  it("treats empty tables as no teams mapped, never the default", async () => {
    const empty = fakeDb({ data: null, error: null }, { data: [], error: null });
    expect(await loadPcoSundaysConfig(empty)).toEqual({ serviceTypeId: DEFAULT_PCO_SUNDAYS_CONFIG.serviceTypeId, teams: [] });
  });

  it("returns null (unavailable) on any other read error, so a hidden team can't reappear", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const denied = fakeDb({ data: null, error: { code: "42501", message: "password=hunter2" } }, { data: [], error: null });
    expect(await loadPcoSundaysConfig(denied)).toBeNull();
    const oneMissing = fakeDb({ data: null, error: { code: "42P01" } }, { data: null, error: { code: "57014" } });
    expect(await loadPcoSundaysConfig(oneMissing)).toBeNull();
    const db = { from: () => { throw new Error("boom"); } };
    expect(await loadPcoSundaysConfig(db)).toBeNull();
    expect(JSON.stringify(spy.mock.calls)).not.toContain("hunter2");
    spy.mockRestore();
  });

  it("a config read error makes the plan unavailable without calling PCO", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { impl, calls } = pcoFetch();
    const db = fakeDb({ data: null, error: { code: "08006" } }, { data: null, error: { code: "08006" } });
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock: fakeClock(), configDb: db });
    expect(out).toMatchObject({ status: "unavailable", plan: null, teams: [] });
    expect(calls).toHaveLength(0);
    spy.mockRestore();
  });
});

describe("loadMissioSundayPlan config source", () => {
  it("reads the config tables when no config is passed", async () => {
    const from = vi.fn((table: string) =>
      table === "missio_pco_config"
        ? { select: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { service_type_id: "1846441" }, error: null }) }) }) }
        : {
            select: () => ({
              order: async () => ({
                data: [{ hub_team_id: "welcoming", pco_team_name: "Host", pco_team_id: null, is_public: true, sort: 0 }],
                error: null,
              }),
            }),
          }
    );
    const { impl } = pcoFetch();
    const out = await loadMissioSundayPlan({ enabled: true, fetchImpl: impl, env: ENV, clock: fakeClock(), configDb: { from } });
    expect(from).toHaveBeenCalledWith("missio_pco_team_map");
    expect(out.teams.find((t) => t.name === "Host")).toMatchObject({ hubTeamId: "welcoming", isPublic: true });
  });

  it("does not read config when disabled", async () => {
    const from = vi.fn();
    await loadMissioSundayPlan({ configDb: { from } });
    expect(from).not.toHaveBeenCalled();
  });
});

describe("before-flag-on fixes (Review 593240dd)", () => {
  const team = (id: string, name: string) => ({ type: "Team", id, attributes: { name } });

  it("lets only one PCO team claim each mapping (first in PCO order, exact name wins)", () => {
    const config = DEFAULT_PCO_SUNDAYS_CONFIG;
    const twoUshers = matchPcoTeamConfigs([team("1", "Ushers (Team 1)"), team("2", "Ushers (Leaders only)")], config);
    expect(twoUshers.get("1")?.hubTeamId).toBe("welcoming");
    expect(twoUshers.has("2")).toBe(false);
    const exactLater = matchPcoTeamConfigs([team("1", "Ushers (Leaders only)"), team("2", "Ushers")], config);
    expect(exactLater.get("2")?.hubTeamId).toBe("welcoming");
    expect(exactLater.has("1")).toBe(false);
    const pinned = matchPcoTeamConfigs([team("1", "Ushers"), team("9", "Door team")], {
      ...config,
      teams: [{ hubTeamId: "welcoming", pcoTeamName: "Ushers", pcoTeamId: "9", isPublic: true }],
    });
    expect(pinned.get("9")?.hubTeamId).toBe("welcoming");
    expect(pinned.has("1")).toBe(false);
  });

  it("buildSundayPlan keeps the second same-name team private and unmapped", () => {
    const raw: PcoServicesRaw = {
      ...RAW,
      teams: { data: [team("1", "Ushers (Team 1)"), team("2", "Ushers (Leaders only)")], included: [] },
      teamMembers: { data: [] },
      neededPositions: { data: [] },
    };
    const out = buildSundayPlan(raw, DEFAULT_PCO_SUNDAYS_CONFIG, "2026-11-30T00:00:00.000Z");
    const byId = new Map(out.teams.map((t) => [t.pcoTeamId, t]));
    expect(byId.get("1")).toMatchObject({ hubTeamId: "welcoming", isPublic: true, publicKey: "ushers" });
    expect(byId.get("2")).toMatchObject({ hubTeamId: null, isPublic: false, publicKey: null });
  });

  it("hands each caller its own copy, so mutating a result can't corrupt the cache", async () => {
    const { impl, calls } = pcoFetch();
    const opts = { enabled: true, fetchImpl: impl, env: ENV, clock: fakeClock() };
    const first = await loadMissioSundayPlan(opts);
    const count = first.teams.length;
    expect(count).toBeGreaterThan(0);
    first.teams.length = 0;
    if (first.plan) first.plan.serviceTimes.length = 0;
    const second = await loadMissioSundayPlan(opts);
    expect(second.teams).toHaveLength(count);
    second.teams[0].positions.length = 0;
    const third = await loadMissioSundayPlan(opts);
    expect(third.teams[0].positions.length).toBeGreaterThan(0);
    expect(calls).toHaveLength(4);
  });

  it("maps public serve-form keys only for public, mapped teams", () => {
    expect(pcoPublicTeamKey("tech-team", true)).toBe("tech");
    expect(pcoPublicTeamKey("setup-and-set-down", true)).toBe("setup");
    expect(pcoPublicTeamKey("welcoming", true)).toBe("ushers");
    expect(pcoPublicTeamKey("kids-church", true)).toBe("kids-church");
    expect(pcoPublicTeamKey("intercession", true)).toBe("intercession");
    expect(pcoPublicTeamKey("hospitality", true)).toBe("hospitality");
    expect(pcoPublicTeamKey("hospitality", false)).toBeNull();
    expect(pcoPublicTeamKey(null, true)).toBeNull();
    expect(pcoPublicTeamKey("something-new", true)).toBeNull();
  });

  it("gives every position a slots total", () => {
    const out = buildSundayPlan(RAW, DEFAULT_PCO_SUNDAYS_CONFIG, "2026-11-30T00:00:00.000Z");
    for (const t of out.teams) {
      for (const p of t.positions) expect(p.slots).toBe(p.confirmed + p.pending + p.stillNeeded);
      expect(t.slots).toBe(t.positions.reduce((n, p) => n + p.slots, 0));
    }
  });
});
