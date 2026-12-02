import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
const access = vi.hoisted(() => ({ requireOrgRole: vi.fn(), MISSIO_SLUG: "missio" }));
vi.mock("@/lib/missio/access", () => access);
const grant = vi.hoisted(() => ({ accountIsActive: vi.fn(async () => true) }));
vi.mock("@/lib/auth/grant-scope", () => grant);
vi.mock("@/lib/missio/sunday-feedback/server/live", () => ({ liveSummaryDeps: () => ({}) }));
const loader = vi.hoisted(() => ({ loadFeedbackEntries: vi.fn() }));
vi.mock("@/lib/missio/sunday-feedback/server/entries-load", () => loader);
const flags = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/missio/sunday-feedback/flags", () => ({ sundayFeedbackSummaryActive: () => flags.on }));

import { GET } from "./route";

const get = (q = "") => GET(new Request(`https://hub.test/api/missio/sundays/feedback-entries${q}`));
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

describe("GET /api/missio/sundays/feedback-entries", () => {
  it("neither the WhatsApp feedback nor the open link on → 404 before any auth or DB call", async () => {
    flags.on = false;
    const res = await get();
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(""); // plain 404: no body, no code
    expect(res.headers.get("content-type")).toBeNull();
    expect(access.requireOrgRole).not.toHaveBeenCalled();
    expect(loader.loadFeedbackEntries).not.toHaveBeenCalled();
  });

  it("asks for pastor or admin", async () => {
    loader.loadFeedbackEntries.mockResolvedValue({ status: "ok", result: {} });
    await get();
    expect(access.requireOrgRole).toHaveBeenCalledWith("missio", ["pastor", "admin"]);
  });

  it.each([
    [["pastor"], 200],
    [["admin"], 200],
    [["team_leader"], 403],
    [["coach"], 403],
    [[], 403],
  ])("roles %j → %i", async (roles, status) => {
    held = roles;
    loader.loadFeedbackEntries.mockResolvedValue({ status: "ok", result: { sundays: [] } });
    expect((await get()).status).toBe(status);
    expect(loader.loadFeedbackEntries).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it("an inactive pastor is refused", async () => {
    grant.accountIsActive.mockResolvedValue(false);
    expect((await get()).status).toBe(403);
    expect(loader.loadFeedbackEntries).not.toHaveBeenCalled();
  });

  it("passes sunday / from / to through; the answer is private and uncached", async () => {
    loader.loadFeedbackEntries.mockResolvedValue({ status: "ok", result: { sundays: [] } });
    const res = await get("?from=2026-11-01&to=2026-11-29");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ sundays: [] });
    expect(loader.loadFeedbackEntries.mock.calls[0][1]).toEqual({ sunday: null, from: "2026-11-01", to: "2026-11-29" });
    await get("?sunday=2026-11-22");
    expect(loader.loadFeedbackEntries.mock.calls[1][1]).toEqual({ sunday: "2026-11-22", from: null, to: null });
  });

  it("an invalid query → 400 invalid_input; off or no org → 404; a throw → 500 server_error", async () => {
    loader.loadFeedbackEntries.mockResolvedValueOnce({ status: "invalid_input" });
    const a = await get("?sunday=2026-11-23");
    expect(a.status).toBe(400);
    expect((await a.json()).code).toBe("invalid_input");
    loader.loadFeedbackEntries.mockResolvedValueOnce({ status: "no_org" });
    expect((await get()).status).toBe(404);
    loader.loadFeedbackEntries.mockResolvedValueOnce({ status: "off" }); // a flag flip between the two checks
    const off = await get();
    expect([off.status, await off.text()]).toEqual([404, ""]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    loader.loadFeedbackEntries.mockRejectedValueOnce(new Error("boom"));
    const c = await get();
    expect(c.status).toBe(500);
    expect((await c.json()).code).toBe("server_error");
  });
});
