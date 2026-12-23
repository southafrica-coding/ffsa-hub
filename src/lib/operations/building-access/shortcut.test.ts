import { describe, expect, it, vi } from "vitest";
// main has no vitest alias for server-only (the Departments stack adds one); mock it like the rest of main.
vi.mock("server-only", () => ({}));
import { alarmShortcutFor } from "./shortcut";

const LIVE = { VERCEL_ENV: "production", OLARM_API_TOKEN: "t".repeat(40), OLARM_DEVICE_ID: "dev-1", OLARM_AREAS: "1:Main building,2:Offices" };
const rpcClient = (result: unknown) => ({ rpc: vi.fn(async () => result) });

describe("Home Alarm shortcut: decided on the server (r10)", () => {
  it("production, connected, and 486 says alarm-allowed: shown, not demo", async () => {
    const c = rpcClient({ data: true, error: null });
    expect(await alarmShortcutFor(c, "u1", LIVE)).toEqual({ show: true, demo: false, areaCount: 2 });
    expect(c.rpc).toHaveBeenCalledWith("ops_access_alarm_allowed", { p_user: "u1" });
  });

  it("no alarm control: hidden", async () => {
    expect(await alarmShortcutFor(rpcClient({ data: false, error: null }), "u1", LIVE)).toEqual({ show: false });
    expect(await alarmShortcutFor(rpcClient({ data: null, error: { message: "boom" } }), "u1", LIVE)).toEqual({ show: false });
    const throws = { rpc: vi.fn(async () => { throw new Error("down"); }) };
    expect(await alarmShortcutFor(throws, "u1", LIVE)).toEqual({ show: false });
    expect(await alarmShortcutFor(rpcClient({ data: true, error: null }), null, LIVE)).toEqual({ show: false });
  });

  it("alarm not connected (production without OLARM_*): hidden, and no DB call", async () => {
    const c = rpcClient({ data: true, error: null });
    expect(await alarmShortcutFor(c, "u1", { VERCEL_ENV: "production" })).toEqual({ show: false });
    expect(await alarmShortcutFor(c, "u1", { NODE_ENV: "test" })).toEqual({ show: false });
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("Vercel preview: the demo card, with no DB read", async () => {
    const c = rpcClient({ data: false, error: null });
    const s = await alarmShortcutFor(c, "u1", { VERCEL_ENV: "preview" });
    expect(s.show && s.demo).toBe(true);
    expect(c.rpc).not.toHaveBeenCalled();
  });
});
