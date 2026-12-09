import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const from = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) }, from, rpc }),
}));
vi.mock("@/lib/slack/client", () => ({ postMessage: vi.fn(), updateMessage: vi.fn() }));

import { POST } from "./route";
import { demoSeed } from "@/lib/operations/building-access/demo";

const call = (body: unknown, slug = "operations") =>
  POST(new Request("http://hub.test/api/departments/operations/access", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ slug }),
  });

beforeEach(() => {
  from.mockReset();
  rpc.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/departments/operations/access on a preview (demo)", () => {
  beforeEach(() => vi.stubEnv("VERCEL_ENV", "preview"));

  it("runs the action on the demo state and never touches the database", async () => {
    const res = await call({ action: "decide", member_id: "demo-m-6", decision: "approved", demoState: demoSeed("admin") });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.demo).toBe(true);
    expect(json.demoState.members.find((m: { id: string }) => m.id === "demo-m-6").status).toBe("approved");
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a school leader (not on the list) can send a school-leader request, which lands pending", async () => {
    const res = await call({
      action: "school_request",
      full_name: "Pat Principal",
      reason: "Head of a school",
      season_end: "2027-03-31",
      demoState: demoSeed("school"),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.demoState.members.find((m: { fullName: string }) => m.fullName === "Pat Principal")).toMatchObject({
      requestType: "school_leader_self",
      status: "pending",
      sponsorId: null,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("still checks permissions on the server (a list member can't approve)", async () => {
    const res = await call({ action: "decide", member_id: "demo-m-6", decision: "approved", demoState: demoSeed("member") });
    expect(res.status).toBe(403);
    expect(from).not.toHaveBeenCalled();
  });

  it("needs the confirm to disarm, and logs a done disarm", async () => {
    const s = demoSeed("member");
    expect((await call({ action: "alarm", command: "disarm", area: 1, demoState: s })).status).toBe(400);
    const ok = await call({ action: "alarm", command: "disarm", area: 1, confirm: true, demoState: s });
    expect(ok.status).toBe(200);
    expect((await ok.json()).demoState.alarmLog[0]).toMatchObject({ command: "disarm", result: "ok", mock: true });
  });

  it("404s for any other department", async () => {
    expect((await call({ action: "decide" }, "finance")).status).toBe(404);
  });
});

describe("on production", () => {
  beforeEach(() => vi.stubEnv("VERCEL_ENV", "production"));

  it("never runs demo: tables missing means 503, and the demo state is ignored", async () => {
    from.mockImplementation(() => ({
      select: () => Promise.resolve({ data: null, error: { code: "42P01", message: 'relation "ops_access_groups" does not exist' } }),
    }));
    const res = await call({ action: "decide", member_id: "demo-m-6", decision: "approved", demoState: demoSeed("admin") });
    expect(res.status).toBe(503);
    expect((await res.json()).demoState).toBeUndefined();
  });
});
