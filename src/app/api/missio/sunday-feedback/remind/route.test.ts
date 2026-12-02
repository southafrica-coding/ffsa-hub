import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
const access = vi.hoisted(() => ({ requireOrgRole: vi.fn(), MISSIO_SLUG: "missio" }));
vi.mock("@/lib/missio/access", () => access);
const grant = vi.hoisted(() => ({ accountIsActive: vi.fn(async () => true) }));
vi.mock("@/lib/auth/grant-scope", () => grant);
const live = vi.hoisted(() => ({ liveRemindDeps: vi.fn(() => ({ marker: "deps" })) }));
vi.mock("@/lib/missio/sunday-feedback/server/remind-live", () => live);
const core = vi.hoisted(() => ({ remindTeam: vi.fn() }));
vi.mock("@/lib/missio/sunday-feedback/server/remind", () => core);

import { POST } from "./route";

const post = (body: unknown = { serviceDate: "2026-11-29", team: "welcoming" }, raw?: string) =>
  POST(new Request("https://hub.test/api/missio/sunday-feedback/remind", { method: "POST", body: raw ?? JSON.stringify(body) }));

let held: string[] = ["pastor"];
function asHasOrgRole(_slug: string, wanted?: readonly string[]) {
  const ok = wanted ? wanted.some((role) => held.includes(role)) : held.length > 0;
  return Promise.resolve(
    ok
      ? { user: { id: "u1" }, orgId: "org-missio", roles: held, supabase: {} }
      : { response: NextResponse.json({ error: "Not authorized", code: "forbidden" }, { status: 403 }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
  held = ["pastor"];
  access.requireOrgRole.mockImplementation(asHasOrgRole);
  grant.accountIsActive.mockResolvedValue(true);
  core.remindTeam.mockResolvedValue({ status: 200, body: { team: "welcoming", remindedAt: "t", nextAllowedAt: "n", channels: ["email"], skipped: [] } });
});

describe("POST /api/missio/sunday-feedback/remind", () => {
  it.each([undefined, "1", "TRUE", "false"])("open link flag %j → an authorised caller gets 404 { error: not_enabled }; nothing is built, read, claimed or sent", async (value) => {
    if (value === undefined) vi.unstubAllEnvs();
    else vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", value);
    const res = await post();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_enabled" });
    expect(live.liveRemindDeps).not.toHaveBeenCalled();
    expect(core.remindTeam).not.toHaveBeenCalled();
  });

  it("flag off does not fingerprint the route: no session is 401, the wrong role 403, an inactive account 403, exactly as with the flag on", async () => {
    vi.unstubAllEnvs();
    access.requireOrgRole.mockResolvedValueOnce({ response: NextResponse.json({ error: "Not authenticated", code: "unauthenticated" }, { status: 401 }) });
    const anon = await post();
    expect([anon.status, await anon.json()]).toEqual([401, { error: "unauthenticated" }]);
    held = ["house_church_leader"];
    const wrongRole = await post();
    expect([wrongRole.status, await wrongRole.json()]).toEqual([403, { error: "forbidden" }]);
    held = ["pastor"];
    grant.accountIsActive.mockResolvedValue(false);
    const inactive = await post();
    expect([inactive.status, await inactive.json()]).toEqual([403, { error: "forbidden" }]);
    expect(live.liveRemindDeps).not.toHaveBeenCalled();
    expect(core.remindTeam).not.toHaveBeenCalled();
  });

  it("asks for pastor only, the same as the read routes", async () => {
    await post();
    expect(access.requireOrgRole).toHaveBeenCalledWith("missio", ["pastor"]);
  });

  it.each([
    [["pastor"], 200],
    [["admin"], 403],
    [["pastor", "team_leader"], 200],
    [["coach"], 403],
    [["team_leader"], 403],
    [["house_church_leader"], 403],
    [["finance"], 403],
    [[], 403],
  ])("roles %j → %i", async (roles, status) => {
    held = roles;
    expect((await post()).status).toBe(status);
    expect(core.remindTeam).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it("401 unauthenticated and 403 forbidden are { error } only", async () => {
    access.requireOrgRole.mockResolvedValueOnce({ response: NextResponse.json({ error: "Not authenticated", code: "unauthenticated" }, { status: 401 }) });
    const a = await post();
    expect(a.status).toBe(401);
    expect(await a.json()).toEqual({ error: "unauthenticated" });
    held = [];
    const b = await post();
    expect(b.status).toBe(403);
    expect(await b.json()).toEqual({ error: "forbidden" });
    access.requireOrgRole.mockResolvedValueOnce({ response: NextResponse.json({ error: "x", code: "server_error" }, { status: 500 }) });
    const c = await post();
    expect(c.status).toBe(500);
    expect(await c.json()).toEqual({ error: "server_error" });
    expect(core.remindTeam).not.toHaveBeenCalled();
  });

  it("the per-team seam is asked with the caller's roles and the team key (and can refuse without sending)", async () => {
    await post({ serviceDate: "2026-11-29", team: "worship" });
    expect(core.remindTeam).toHaveBeenCalledTimes(1);
    core.remindTeam.mockClear();
    // A roles list that passes requireOrgRole but not the seam never reaches the flow.
    access.requireOrgRole.mockResolvedValueOnce({ user: { id: "u9" }, orgId: "org-missio", roles: ["coach"], supabase: {} });
    const res = await post();
    expect([res.status, await res.json()]).toEqual([403, { error: "forbidden" }]);
    expect(core.remindTeam).not.toHaveBeenCalled();
  });

  it("an inactive account is refused", async () => {
    grant.accountIsActive.mockResolvedValue(false);
    const res = await post();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
    expect(core.remindTeam).not.toHaveBeenCalled();
  });

  it.each([["not json", undefined, "{nope"], ["an array", [1], undefined], ["null", null, undefined]])("%s body → 400 invalid_request or a core validation error", async (_l, body, raw) => {
    core.remindTeam.mockResolvedValue({ status: 400, error: "invalid_request" });
    const res = await post(body, raw);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
  });

  it("passes serviceDate, team and the caller's user id to the flow; the 200 body is private and uncached", async () => {
    const res = await post({ serviceDate: "2026-11-29", team: "welcoming", extra: "ignored" });
    expect(core.remindTeam).toHaveBeenCalledWith({ marker: "deps" }, { serviceDate: "2026-11-29", team: "welcoming", actorId: "u1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ team: "welcoming", remindedAt: "t", nextAllowedAt: "n", channels: ["email"], skipped: [] });
  });

  it.each([
    [{ status: 400, error: "invalid_request" }, 400, { error: "invalid_request" }],
    [{ status: 404, error: "no_lead" }, 404, { error: "no_lead" }],
    [{ status: 409, error: "already_submitted" }, 409, { error: "already_submitted" }],
    [{ status: 429, error: "cooldown", nextAllowedAt: "2026-11-30T12:00:00.000Z" }, 429, { error: "cooldown", nextAllowedAt: "2026-11-30T12:00:00.000Z" }],
    [{ status: 503, error: "channel_unavailable" }, 503, { error: "channel_unavailable" }],
    [{ status: 500, error: "server_error" }, 500, { error: "server_error" }],
  ])("flow result %j → %i %j", async (result, status, body) => {
    core.remindTeam.mockResolvedValue(result);
    const res = await post();
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
  });

  it("an unexpected throw is 500 { error: server_error }", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    core.remindTeam.mockRejectedValue(new Error("boom"));
    const res = await post();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
  });

  it("the route comment says only an active pastor, not pastor or admin", async () => {
    const { readFile } = await import("node:fs/promises");
    const src = await readFile(new URL("./route.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/pastor or admin/);
    expect(src).toMatch(/only an active pastor ever/);
  });
});
