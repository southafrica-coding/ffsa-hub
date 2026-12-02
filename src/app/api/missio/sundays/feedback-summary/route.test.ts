import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
const access = vi.hoisted(() => ({ requireOrgRole: vi.fn(), MISSIO_SLUG: "missio" }));
vi.mock("@/lib/missio/access", () => access);
const grant = vi.hoisted(() => ({ accountIsActive: vi.fn(async () => true) }));
vi.mock("@/lib/auth/grant-scope", () => grant);
vi.mock("@/lib/missio/sunday-feedback/server/live", () => ({ liveSummaryDeps: () => ({}) }));
const loader = vi.hoisted(() => ({ loadSundayFeedbackSummary: vi.fn() }));
vi.mock("@/lib/missio/sunday-feedback/server/summary-load", () => loader);
const flags = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/missio/sunday-feedback/flags", () => ({ sundayFeedbackSummaryActive: () => flags.on }));

import { GET } from "./route";

const get = (q = "") => GET(new Request(`https://hub.test/api/missio/sundays/feedback-summary${q}`));
/** The caller's Missio org_staff_roles; requireOrgRole is modelled like has_org_role. */
let held: string[] = ["pastor"];
function asHasOrgRole(_slug: string, wanted?: readonly string[]) {
  const ok = wanted ? wanted.some((role) => held.includes(role)) : held.length > 0;
  return Promise.resolve(
    ok
      ? { user: { id: "u1" }, orgId: "org-missio", roles: held, supabase: {} }
      : { response: NextResponse.json({ error: "Not authorized" }, { status: 403 }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  flags.on = true;
  held = ["pastor"];
  access.requireOrgRole.mockImplementation(asHasOrgRole);
  grant.accountIsActive.mockResolvedValue(true);
});

describe("GET /api/missio/sundays/feedback-summary", () => {
  it("flag off → 404 before any auth or DB call", async () => {
    flags.on = false;
    const res = await get();
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(""); // plain 404: no body, no code
    expect(access.requireOrgRole).not.toHaveBeenCalled();
    expect(loader.loadSundayFeedbackSummary).not.toHaveBeenCalled();
  });

  it("asks has_org_role for pastor or admin (472 RLS and the debrief use the same pair)", async () => {
    loader.loadSundayFeedbackSummary.mockResolvedValue({ status: "ok", summary: {} });
    await get();
    expect(access.requireOrgRole).toHaveBeenCalledWith("missio", ["pastor", "admin"]);
  });

  it.each([
    [["pastor"], 200],
    [["admin"], 200],
    [["pastor", "team_leader"], 200],
    [["team_leader"], 403],
    [["coach"], 403],
    [["house_church_leader"], 403],
    [[], 403],
  ])("roles %j → %i", async (roles, status) => {
    held = roles;
    loader.loadSundayFeedbackSummary.mockResolvedValue({ status: "ok", summary: { serviceDate: "2026-11-29" } });
    expect((await get()).status).toBe(status);
    expect(loader.loadSundayFeedbackSummary).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it("an inactive pastor or admin is refused", async () => {
    grant.accountIsActive.mockResolvedValue(false);
    for (const roles of [["pastor"], ["admin"]]) {
      held = roles;
      expect((await get()).status).toBe(403);
    }
    expect(loader.loadSundayFeedbackSummary).not.toHaveBeenCalled();
  });

  it("returns the summary, private and uncached; passes the date through", async () => {
    loader.loadSundayFeedbackSummary.mockResolvedValue({ status: "ok", summary: { serviceDate: "2026-11-22" } });
    const res = await get("?date=2026-11-22");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ serviceDate: "2026-11-22" });
    expect(loader.loadSundayFeedbackSummary.mock.calls[0][1]).toEqual({ serviceDate: "2026-11-22" });
  });

  it("a non-Sunday date → 400", async () => {
    loader.loadSundayFeedbackSummary.mockResolvedValue({ status: "invalid_date" });
    expect((await get("?date=2026-11-23")).status).toBe(400);
  });
});
