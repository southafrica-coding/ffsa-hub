import { vi, describe, expect, it } from "vitest";
// main has no vitest alias for server-only (the Departments stack adds one); mock it like the rest of main.
vi.mock("server-only", () => ({}));
import {
  EXPECTED_AFTER,
  OLARM_ACTION,
  OLARM_API_BASE,
  createOlarmClient,
  mapOlarmAreaState,
  olarmConfigured,
  olarmFailureDetail,
  parseOlarmAreas,
} from "./olarm";

// Never the real API: every test passes a fake fetch.
const TOKEN = "api_SECRET-token-for-tests-only";
type Call = { url: string; init: RequestInit };

function fakeFetch(respond: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const c = { url, init };
    calls.push(c);
    return respond(c);
  };
  return { fetch, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const DEVICE = {
  deviceId: "dev-123",
  deviceState: { areas: ["arm", "notready", "stayarm2", "exitdelay"] },
  deviceProfile: { areasLabels: ["Main hall", "Offices", "", "  "] },
};

describe("Olarm client (mocked fetch)", () => {
  it("POSTs {actionCmd, actionNum} with the Bearer token to /devices/{id}/actions", async () => {
    const f = fakeFetch(() => json({}));
    const c = createOlarmClient({ token: TOKEN, deviceId: "dev-123" }, { fetch: f.fetch });
    expect(await c.action("arm", 1)).toEqual({ ok: true, status: 200 });
    expect(await c.action("stay", 2)).toMatchObject({ ok: true });
    expect(await c.action("sleep", 1)).toMatchObject({ ok: true });
    expect(await c.action("disarm", 1)).toMatchObject({ ok: true });
    expect(f.calls[0].url).toBe(`${OLARM_API_BASE}/devices/dev-123/actions`);
    expect(f.calls[0].url).toBe("https://api.olarm.com/api/v4/devices/dev-123/actions");
    expect(f.calls[0].init.method).toBe("POST");
    expect((f.calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(f.calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { actionCmd: "area-arm", actionNum: 1 },
      { actionCmd: "area-stay", actionNum: 2 },
      { actionCmd: "area-sleep", actionNum: 1 },
      { actionCmd: "area-disarm", actionNum: 1 },
    ]);
    expect(f.calls[0].init.redirect).toBe("error");
    expect(f.calls[0].init.cache).toBe("no-store");
    expect(f.calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  it("refuses areas outside 1–8 without calling", async () => {
    const f = fakeFetch(() => json({}));
    const c = createOlarmClient({ token: TOKEN, deviceId: "dev-123" }, { fetch: f.fetch });
    for (const a of [0, 9, 1.5, -1]) expect(await c.action("arm", a)).toMatchObject({ ok: false, kind: "bad_area" });
    expect(f.calls).toHaveLength(0);
  });

  it("GETs /devices/{id} and maps each area's state and name (bare or {data} shape)", async () => {
    for (const body of [DEVICE, { data: DEVICE }]) {
      const f = fakeFetch(() => json(body));
      const r = await createOlarmClient({ token: TOKEN, deviceId: "dev-123" }, { fetch: f.fetch }).readState();
      expect(f.calls[0].url).toBe(`${OLARM_API_BASE}/devices/dev-123`);
      expect(f.calls[0].init.method).toBe("GET");
      expect(r).toEqual({
        ok: true,
        status: 200,
        areas: [
          { num: 1, state: "armed", raw: "arm", label: "Main hall" },
          { num: 2, state: "notready", raw: "notready", label: "Offices" },
          { num: 3, state: "stay", raw: "stayarm2", label: null },
          { num: 4, state: "pending", raw: "exitdelay", label: null },
        ],
      });
    }
  });

  it("401/403 is auth, 429 rate-limited, 5xx http, junk bad_response; never the token in a result", async () => {
    const cases: [Response | (() => never), string][] = [
      [new Response("no", { status: 401 }), "auth"],
      [new Response("no", { status: 403 }), "auth"],
      [new Response("slow down", { status: 429 }), "rate_limited"],
      [new Response("oops", { status: 500 }), "http"],
      [json({ deviceState: {} }), "bad_response"],
      [new Response("<html>", { status: 200 }), "bad_response"],
      [() => { throw new TypeError("fetch failed"); }, "network"],
    ];
    for (const [res, kind] of cases) {
      const f = fakeFetch(() => (typeof res === "function" ? res() : res.clone()));
      const r = await createOlarmClient({ token: TOKEN, deviceId: "dev-123" }, { fetch: f.fetch }).readState();
      expect(r).toMatchObject({ ok: false, kind });
      expect(JSON.stringify(r)).not.toContain(TOKEN);
      if (!r.ok) expect(olarmFailureDetail(r)).not.toContain(TOKEN);
    }
  });

  it("times out (abort) after the timeout", async () => {
    const f = fakeFetch(
      (c) =>
        new Promise<Response>((_, reject) => {
          c.init.signal!.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        })
    );
    const r = await createOlarmClient({ token: TOKEN, deviceId: "dev-123" }, { fetch: f.fetch, timeoutMs: 20 }).action("arm", 1);
    expect(r).toEqual({ ok: false, kind: "timeout", status: null });
    expect(olarmFailureDetail(r as never)).toMatch(/within 8 s/);
  });

  it("strips anything odd from Olarm's raw state text before it reaches the log", async () => {
    const f = fakeFetch(() => json({ deviceState: { areas: ["arm\n<script>", 42] }, deviceProfile: { areasLabels: [] } }));
    const r = await createOlarmClient({ token: TOKEN, deviceId: "dev-123" }, { fetch: f.fetch }).readState();
    expect(r.ok && r.areas.map((a) => a.raw)).toEqual(["armscript", "?"]);
    expect(r.ok && r.areas.map((a) => a.state)).toEqual(["unknown", "unknown"]);
  });
});

describe("Olarm mapping and settings", () => {
  it("maps Olarm's area states", () => {
    expect(mapOlarmAreaState("arm")).toBe("armed");
    expect(mapOlarmAreaState("disarm")).toBe("disarmed");
    expect(mapOlarmAreaState("notready")).toBe("notready");
    expect(mapOlarmAreaState("stay")).toBe("stay");
    expect(mapOlarmAreaState("stayarm1")).toBe("stay");
    expect(mapOlarmAreaState("sleep")).toBe("sleep");
    expect(mapOlarmAreaState("partarm1")).toBe("partial");
    expect(mapOlarmAreaState("countdown")).toBe("pending");
    expect(mapOlarmAreaState("entrydelay")).toBe("pending");
    expect(mapOlarmAreaState("alarm")).toBe("alarm");
    expect(mapOlarmAreaState("fire")).toBe("alarm");
    expect(mapOlarmAreaState("whatever")).toBe("unknown");
    expect(mapOlarmAreaState(null)).toBe("unknown");
    expect(OLARM_ACTION).toEqual({ arm: "area-arm", stay: "area-stay", sleep: "area-sleep", disarm: "area-disarm" });
    expect(EXPECTED_AFTER.disarm).toContain("disarmed");
    expect(EXPECTED_AFTER.arm).not.toContain("notready");
  });

  it("OLARM_AREAS: '1:Main building,2:Offices' or '1,2'; anything else is not connected", () => {
    expect(parseOlarmAreas("1:Main building,2:Offices")).toEqual([
      { num: 1, label: "Main building" },
      { num: 2, label: "Offices" },
    ]);
    expect(parseOlarmAreas(" 1 , 2 ")).toEqual([
      { num: 1, label: null },
      { num: 2, label: null },
    ]);
    expect(parseOlarmAreas("1:" + "x".repeat(80))?.[0].label).toHaveLength(60);
    for (const bad of ["", "0", "9:X", "1,1", "a:b", "1;2", undefined, null]) expect(parseOlarmAreas(bad as string)).toBeNull();
    const env = { OLARM_API_TOKEN: TOKEN, OLARM_DEVICE_ID: "dev-123", OLARM_AREAS: "1" };
    expect(olarmConfigured(env)).toBe(true);
    expect(olarmConfigured({ ...env, OLARM_API_TOKEN: "has space here" })).toBe(false);
    expect(olarmConfigured({ ...env, OLARM_DEVICE_ID: "a/b" })).toBe(false);
    expect(olarmConfigured({ ...env, OLARM_AREAS: undefined })).toBe(false);
  });
});
