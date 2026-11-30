import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireOrgRole = vi.fn();
const loadMissioSundayPlan = vi.fn();

vi.mock("@/lib/missio/access", () => ({
  MISSIO_HOUSE_ROLES: ["pastor", "coach", "house_church_leader"],
  MISSIO_SLUG: "missio",
  requireOrgRole: (...args: unknown[]) => requireOrgRole(...args),
}));

vi.mock("@/lib/missio/serve-join/flags", () => ({
  PCO_SUNDAYS_ENABLED: false,
}));

vi.mock("@/lib/missio/serve-join/pco-services", () => ({
  loadMissioSundayPlan: (...args: unknown[]) => loadMissioSundayPlan(...args),
  normalizePcoTeamName: (value: string) => value.trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, ""),
}));

import { loadMissioSundayTeamRoster, loadSundaysBoard, MISSIO_SUNDAYS_ROLES } from "./sundays-data";

describe("Sundays flag and leader gates", () => {
  beforeEach(() => {
    requireOrgRole.mockReset();
    loadMissioSundayPlan.mockReset();
  });

  it("uses the same roles as canAccessMissio for the roster", () => {
    expect(MISSIO_SUNDAYS_ROLES).toEqual(["pastor", "coach", "house_church_leader"]);
  });

  it("keeps the board off when the flag is off, without calling Planning Center", async () => {
    const view = await loadSundaysBoard();
    expect(view).toEqual({ enabled: false });
    expect(loadMissioSundayPlan).not.toHaveBeenCalled();
  });

  it("loads the board when the flag is passed on", async () => {
    loadMissioSundayPlan.mockResolvedValue({
      status: "ok",
      serviceTypeId: "1846441",
      plan: { id: "p1", title: null, seriesTitle: "BIG CHURCH DECEMBER", dates: "December 6, 2026", sortDate: "2026-12-06T07:00:00Z" },
      teams: [],
      unmatchedHubTeamIds: [],
      fetchedAt: "2026-11-30T15:12:00Z",
    });
    const view = await loadSundaysBoard({ enabled: true, config: { serviceTypeId: "1846441", teams: [] } });
    expect(view.enabled).toBe(true);
    if (view.enabled) {
      expect(view.result.status).toBe("ok");
      expect(view.result.plan?.serviceTimes).toEqual([]);
    }
  });

  it("returns the 401/403 response and no roster when the leader gate refuses", async () => {
    const denied = NextResponse.json({ error: "Not authorized", code: "forbidden" }, { status: 403 });
    const result = await loadMissioSundayTeamRoster(
      { teamId: "1" },
      { requireAccess: async () => ({ response: denied }), enabled: true }
    );
    expect("response" in result).toBe(true);
    if ("response" in result) expect(result.response.status).toBe(403);
  });

  it("returns a disabled roster, not names, when the caller is a leader but the flag is off", async () => {
    const result = await loadMissioSundayTeamRoster(
      { teamId: "1" },
      { requireAccess: async () => ({ ok: true }), enabled: false, now: "2026-11-30T15:12:00Z" }
    );
    expect("roster" in result).toBe(true);
    if ("roster" in result) {
      expect(result.roster.status).toBe("disabled");
      expect(result.roster.members).toEqual([]);
      expect(result.roster.team).toBeNull();
    }
  });

  it("prefers a Backend roster function when one is provided", async () => {
    const roster = {
      status: "ok" as const,
      team: { pcoTeamId: "1", name: "Host", hubTeamId: null, isPublic: false },
      plan: null,
      plans: [],
      members: [],
      partial: false,
      fetchedAt: "2026-11-30T15:12:00Z",
    };
    const result = await loadMissioSundayTeamRoster(
      { teamId: "1" },
      { backend: { loadMissioSundayTeamRoster: async () => ({ roster }) } }
    );
    expect(result).toEqual({ roster });
    expect(requireOrgRole).not.toHaveBeenCalled();
  });
});
