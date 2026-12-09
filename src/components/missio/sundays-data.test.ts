import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const loadMissioSundayPlan = vi.fn();
const loadRoster = vi.fn();

vi.mock("@/lib/missio/serve-join/pco-services", () => ({
  loadMissioSundayPlan: (...args: unknown[]) => loadMissioSundayPlan(...args),
}));

vi.mock("@/lib/missio/serve-join/pco-roster", () => ({
  loadMissioSundayTeamRoster: (...args: unknown[]) => loadRoster(...args),
  MISSIO_SUNDAY_ROSTER_ROLES: ["pastor", "team_leader"],
}));

vi.mock("@/lib/missio/serve-join/pco-plan-items", () => ({
  loadMissioSundayRunSheet: vi.fn(),
}));

import { loadMissioSundayTeamRoster, loadSundaysBoard, MISSIO_SUNDAYS_ROLES } from "./sundays-data";

describe("Sundays flag and Backend loader wiring", () => {
  beforeEach(() => {
    loadMissioSundayPlan.mockReset();
    loadRoster.mockReset();
  });

  it("re-exports Backend roster roles: pastor and team_leader only", () => {
    expect(MISSIO_SUNDAYS_ROLES).toEqual(["pastor", "team_leader"]);
  });

  it("re-exports the gated run-sheet loader and not the ungated loadRunSheet", async () => {
    const mod = await import("./sundays-data");
    expect(mod).toHaveProperty("loadMissioSundayRunSheet");
    expect(mod).not.toHaveProperty("loadRunSheet");
  });

  it("keeps the board off when the flag is off, without calling Planning Center", async () => {
    const view = await loadSundaysBoard({ env: {} });
    expect(view).toEqual({ enabled: false });
    expect(loadMissioSundayPlan).not.toHaveBeenCalled();
  });

  it("turns the board on when the injected env is the exact string 'true', and stays off for other values", async () => {
    loadMissioSundayPlan.mockResolvedValue({ status: "ok", plan: null, teams: [] });
    const on = await loadSundaysBoard({ env: { PCO_SUNDAYS_ENABLED: "true" } });
    expect(on).toEqual({ enabled: true, result: { status: "ok", plan: null, teams: [] } });
    expect(loadMissioSundayPlan).toHaveBeenCalledTimes(1);
    expect(loadMissioSundayPlan).toHaveBeenCalledWith({ env: { PCO_SUNDAYS_ENABLED: "true" } });

    loadMissioSundayPlan.mockReset();
    for (const value of [undefined, "1", "TRUE", " true", "false"]) {
      const env = value === undefined ? {} : { PCO_SUNDAYS_ENABLED: value };
      expect(await loadSundaysBoard({ env }), String(value)).toEqual({ enabled: false });
    }
    expect(loadMissioSundayPlan).not.toHaveBeenCalled();

    const forcedOff = await loadSundaysBoard({ enabled: false, env: { PCO_SUNDAYS_ENABLED: "true" } });
    expect(forcedOff).toEqual({ enabled: false });
    expect(loadMissioSundayPlan).not.toHaveBeenCalled();
  });

  it("loads the board when the flag is passed on, passing the plan through unchanged", async () => {
    const result = {
      status: "ok" as const,
      serviceTypeId: "1846441",
      plan: {
        id: "p1",
        title: null,
        seriesTitle: "BIG CHURCH DECEMBER",
        dates: "December 6, 2026",
        sortDate: "2026-12-06T07:00:00Z",
        serviceTimes: [{ kind: "service" as const, name: null, startsAt: "2026-12-06T07:00:00Z", endsAt: null }],
      },
      teams: [],
      unmatchedHubTeamIds: [],
      fetchedAt: "2026-11-30T15:12:00Z",
    };
    loadMissioSundayPlan.mockResolvedValue(result);
    const view = await loadSundaysBoard({ enabled: true, config: { serviceTypeId: "1846441", teams: [] } });
    expect(view).toEqual({ enabled: true, result });
    expect(view.enabled && view.result.plan?.serviceTimes).toEqual(result.plan.serviceTimes);
  });

  it("re-exports Backend's loadMissioSundayTeamRoster", async () => {
    const roster = {
      status: "ok" as const,
      team: { pcoTeamId: "1", name: "Host", hubTeamId: null, isPublic: false, publicKey: null },
      plan: null,
      plans: [],
      members: [],
      partial: false,
      fetchedAt: "2026-11-30T15:12:00Z",
    };
    loadRoster.mockResolvedValue({ roster });
    const out = await loadMissioSundayTeamRoster({ teamId: "1", planId: "2" });
    expect(loadRoster).toHaveBeenCalledWith({ teamId: "1", planId: "2" });
    expect(out).toEqual({ roster });
  });
});

describe("ungated loadRunSheet stays off HTTP and off this barrel", () => {
  it("does not re-export the ungated loadRunSheet", async () => {
    const mod = await import("./sundays-data");
    expect(mod).not.toHaveProperty("loadRunSheet");
    expect(mod).toHaveProperty("loadMissioSundayRunSheet");
  });

  it("HTTP surfaces import only the gated loader", () => {
    const files = [
      "src/app/api/missio/sundays/run-sheet/route.ts",
      "src/app/missio/sundays/run-sheet/page.tsx",
    ];
    for (const file of files) {
      const src = readFileSync(resolve(file), "utf8");
      expect(src, file).not.toMatch(/\bloadRunSheet\b/);
      expect(src, file).toMatch(/\bloadMissioSundayRunSheet\b/);
    }
  });
});
