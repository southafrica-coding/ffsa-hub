import { beforeEach, describe, expect, it, vi } from "vitest";

const loadMissioSundayPlan = vi.fn();
const loadRoster = vi.fn();

vi.mock("@/lib/missio/serve-join/flags", () => ({
  PCO_SUNDAYS_ENABLED: false,
}));

vi.mock("@/lib/missio/serve-join/pco-services", () => ({
  loadMissioSundayPlan: (...args: unknown[]) => loadMissioSundayPlan(...args),
}));

vi.mock("@/lib/missio/serve-join/pco-roster", () => ({
  loadMissioSundayTeamRoster: (...args: unknown[]) => loadRoster(...args),
  MISSIO_SUNDAY_ROSTER_ROLES: ["pastor", "coach", "house_church_leader"],
}));

import { loadMissioSundayTeamRoster, loadSundaysBoard, MISSIO_SUNDAYS_ROLES } from "./sundays-data";

describe("Sundays flag and Backend loader wiring", () => {
  beforeEach(() => {
    loadMissioSundayPlan.mockReset();
    loadRoster.mockReset();
  });

  it("uses the same roles as canAccessMissio for the roster", () => {
    expect(MISSIO_SUNDAYS_ROLES).toEqual(["pastor", "coach", "house_church_leader"]);
  });

  it("keeps the board off when the flag is off, without calling Planning Center", async () => {
    const view = await loadSundaysBoard();
    expect(view).toEqual({ enabled: false });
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
