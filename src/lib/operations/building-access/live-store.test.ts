import { describe, expect, it } from "vitest";
import { LiveStore } from "./live-store";


// r9 (Review S1): the alarm writes go to the service-role client with the
// verified actor, never through the caller's own (RLS) client.
function fakeClient(name: string, calls: string[], data: unknown = "id-1") {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push(`${name}:${fn}:${JSON.stringify(args)}`);
      return { data, error: null };
    },
    from: () => {
      calls.push(`${name}:from`);
      return { upsert: async () => ({ error: null }) };
    },
  };
}
const ACTOR = { userId: "u-1", name: "Lee", canEnrolFace: false, canSignOffWalkthrough: false };

describe("LiveStore alarm writes are server-only (r9)", () => {
  it("log, slot and state go to the service client with p_actor from the verified session", async () => {
    const calls: string[] = [];
    const store = new LiveStore(fakeClient("user", calls), { actorId: "u-1", client: () => fakeClient("svc", calls, { ok: true }) });
    expect((await store.logAlarm({ command: "arm", area: 1, result: "ok", detail: null, olarmStatus: 200, stateAfter: "armed", mock: false }, ACTOR)).ok).toBe(true);
    expect(await store.claimOlarmSlot("read")).toEqual({ ok: true });
    await store.setAreaState(1, "armed", "Hall");
    expect(calls.every((c) => c.startsWith("svc:"))).toBe(true);
    expect(calls[0]).toMatch(/^svc:ops_access_log_alarm:\{"p_actor":"u-1",/);
    expect(calls[1]).toBe('svc:ops_access_olarm_claim:{"p_actor":"u-1","p_kind":"read"}');
    expect(calls[2]).toBe('svc:ops_access_set_area_state:{"p_actor":"u-1","p_area":1,"p_state":"armed","p_label":"Hall"}');
  });

  it("refuses to log for anyone but the verified actor, and fails closed with no service client", async () => {
    const calls: string[] = [];
    const store = new LiveStore(fakeClient("user", calls), { actorId: "u-1", client: () => fakeClient("svc", calls) });
    expect((await store.logAlarm({ command: "arm", area: 1, result: "refused", detail: null }, { ...ACTOR, userId: "someone-else" })).ok).toBe(false);
    const none = new LiveStore(fakeClient("user", calls));
    expect((await none.logAlarm({ command: "arm", area: 1, result: "refused", detail: null }, ACTOR)).ok).toBe(false);
    expect(await none.claimOlarmSlot("action")).toMatchObject({ ok: false, reason: "error" });
    await none.setAreaState(1, "armed");
    const broken = new LiveStore(fakeClient("user", calls), { actorId: "u-1", client: () => { throw new Error("Missing Supabase admin environment variables"); } });
    expect(await broken.claimOlarmSlot("action")).toMatchObject({ ok: false, reason: "error" });
    expect(calls).toEqual([]);
  });

  it("maps the claim's reasons, 'fresh' included", async () => {
    for (const [data, want] of [
      [{ ok: false, reason: "busy", retry_after: 7 }, { ok: false, reason: "busy", retryAfter: 7 }],
      [{ ok: false, reason: "fresh", retry_after: 3 }, { ok: false, reason: "fresh", retryAfter: 3 }],
      [{ ok: false, reason: "user_limit", retry_after: 120 }, { ok: false, reason: "user_limit", retryAfter: 120 }],
      [{ ok: false, reason: "weird" }, { ok: false, reason: "error", retryAfter: 20 }],
    ] as const) {
      const store = new LiveStore(fakeClient("user", []), { actorId: "u-1", client: () => fakeClient("svc", [], data) });
      expect(await store.claimOlarmSlot("read")).toEqual(want);
    }
  });
});
