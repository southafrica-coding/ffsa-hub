// POST /api/vehicles/fleet/vehicles/[id]/points — Log a result (Gideon, 30 Nov 2026).

import { beforeEach, describe, expect, it, vi } from "vitest";
import { seedFleetData, withVehicle } from "@/lib/fleet/testing/seed";

const V = "00000000-0000-0000-0000-000000000004";
const state = vi.hoisted(() => ({ data: null as unknown }));
let canManage = true;
let rpc: "ok" | "missing" | "fail" = "ok";
const calls: Record<string, unknown>[] = [];
const times: unknown[] = [];

vi.mock("@/lib/fleet/api", async (orig) => ({
  ...(await orig<object>()),
  fleetAuth: async () => (canManage ? { ok: true, supabase: {}, user: { id: "u1" }, access: {} } : { ok: false, response: new Response(null, { status: 403 }) }),
  logTime: vi.fn(async (_s: unknown, _u: unknown, e: unknown) => void times.push(e)),
}));
vi.mock("@/lib/fleet/rules", async (orig) => ({ ...(await orig<object>()), todayInSA: () => "2026-11-30" }));
vi.mock("@/lib/fleet/load", () => ({ loadFleet: async () => ({ F: state.data }) }));
vi.mock("@/services/fleet", async (orig) => ({
  isMissing444: (await orig<typeof import("@/services/fleet")>()).isMissing444,
  logFleetPoint: vi.fn(async (_s: unknown, a: Record<string, unknown>) => {
    calls.push(a);
    if (rpc === "missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.fleet_log_point" } };
    return rpc === "ok" ? { data: "log-1", error: null } : { data: null, error: { message: "duplicate key value violates something secret" } };
  }),
}));

import { POST } from "./route";

const seed = seedFleetData("2026-11-30");
const ITEM = seed.checklist.sections[0].items[0].id;
state.data = withVehicle({ ...seed, vehicles: [{ ...seed.vehicles[0], id: V }, ...seed.vehicles.slice(1)] }, V, {
  condition: { [ITEM]: { s: "fix", d: "2026-11-19", n: "Worn", t: seed.checklist.sections[0].items[0].t } },
});

const post = (body: unknown, id = V) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const good = { itemId: ITEM, result: "ok", note: "Fixed by Motech", date: "2026-11-29", by: "Motech", mins: 3 };

describe("POST …/points", () => {
  beforeEach(() => {
    canManage = true;
    rpc = "ok";
    calls.length = 0;
    times.length = 0;
  });

  it("saves the log and the point together, and logs the time", async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, message: "Saved." });
    expect(calls[0]).toMatchObject({ vehicleId: V, itemId: ITEM, result: "ok", note: "Fixed by Motech", checkedOn: "2026-11-29", by: "Motech", was: { s: "fix", d: "2026-11-19", n: "Worn" } });
    expect((calls[0].entry as Record<string, unknown>).s).toBe("ok");
    expect(times).toEqual([{ kind: "admin", vehicleId: V, mins: 3 }]);
  });

  it("refuses bad input before anything is saved", async () => {
    expect((await post({ ...good, result: "mon", note: "" })).status).toBe(400);
    expect((await post({ ...good, itemId: "nope" })).status).toBe(400);
    expect((await post(good, "not-a-uuid")).status).toBe(400);
    expect((await post(good, "00000000-0000-0000-0000-000000000099")).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("only Fleet managers", async () => {
    canManage = false;
    expect((await post(good)).status).toBe(403);
  });

  it("before migration 444: says so, and nothing changes", async () => {
    rpc = "missing";
    const res = await post(good);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/migration 444/);
    expect(times).toHaveLength(0);
  });

  it("a database error isn't echoed", async () => {
    rpc = "fail";
    const res = await post(good);
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toMatch(/secret/);
  });
});
