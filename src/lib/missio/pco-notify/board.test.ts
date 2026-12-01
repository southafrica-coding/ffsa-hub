import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  access: null as unknown,
  roles: [] as Array<readonly string[] | undefined>,
  active: true,
}));
vi.mock("@/lib/missio/access", () => ({
  MISSIO_SLUG: "missio",
  requireOrgRole: vi.fn(async (_slug: string, roles?: readonly string[]) => {
    h.roles.push(roles);
    return h.access;
  }),
}));
vi.mock("@/lib/auth/grant-scope", () => ({ accountIsActive: vi.fn(async () => h.active) }));

import { MISSIO_NOTIFY_BOARD_ROLES, buildNotifyBoard, loadNotifyBoard, parseBoardPlanId } from "./board";
import { GET } from "@/app/api/missio/sundays/notify/route";

const NOW = new Date("2026-12-03T10:00:00Z");
const A = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  updated_at: "2026-12-01T00:00:00Z",
  plan_id: "700",
  plan_starts_at: "2026-12-06T07:30:00Z",
  pco_person_id: `90${id}`,
  pco_team_id: "11",
  pco_team_name: "Worship",
  position_name: "Vocal",
  pco_status: "U" as const,
  decline_reason: null,
  ...over,
});
const msg = (assignment_id: string, direction: "out" | "in", kind: string, status: string, created_at: string) => ({
  assignment_id,
  direction,
  kind,
  status,
  created_at,
  status_at: null,
});

describe("buildNotifyBoard", () => {
  it("shows a row with no request yet", () => {
    const b = buildNotifyBoard([A("1")], [], [], { enabled: false, now: NOW, truncated: false });
    expect(b).toMatchObject({ enabled: false, truncated: false, generatedAt: NOW.toISOString() });
    expect(b.items[0]).toMatchObject({ assignmentId: "1", state: "pending", updatedAt: "2026-12-01T00:00:00Z", request: null, reply: null, awaitingReason: false, writeback: null });
  });

  it("takes the newest request, tap and writeback", () => {
    const b = buildNotifyBoard(
      [A("1", { pco_status: "C" })],
      [
        msg("1", "out", "request", "failed", "2026-12-01T08:00:00Z"),
        msg("1", "out", "request", "read", "2026-12-02T08:00:00Z"),
        msg("1", "in", "accept", "processed", "2026-12-02T09:00:00Z"),
      ],
      [{ assignment_id: "1", action: "accept", status: "succeeded", requested_at: "2026-12-02T09:00:01Z", confirmed_at: "2026-12-02T09:00:02Z" }],
      { enabled: true, now: NOW, truncated: false }
    );
    expect(b.items[0].request).toEqual({ status: "read", at: "2026-12-02T08:00:00Z" });
    expect(b.items[0].reply).toEqual({ kind: "accept", at: "2026-12-02T09:00:00Z" });
    expect(b.items[0].writeback).toEqual({ action: "accept", status: "succeeded", at: "2026-12-02T09:00:02Z" });
    expect(b.items[0]).toMatchObject({ state: "accepted", updatedAt: "2026-12-02T09:00:02Z" });
  });

  it("flags a decline still waiting for its reason, and clears it once written back", () => {
    const waiting = buildNotifyBoard(
      [A("1")],
      [msg("1", "out", "request", "sent", "2026-12-02T08:00:00Z"), msg("1", "in", "decline", "received", "2026-12-02T09:00:00Z")],
      [],
      { enabled: true, now: NOW, truncated: false }
    );
    expect(waiting.items[0]).toMatchObject({ awaitingReason: true, state: "awaiting_reason" });
    const done = buildNotifyBoard(
      [A("1", { pco_status: "D", decline_reason: "Away" })],
      [msg("1", "in", "decline", "processed", "2026-12-02T09:00:00Z")],
      [{ assignment_id: "1", action: "decline", status: "succeeded", requested_at: "2026-12-02T09:15:00Z", confirmed_at: null }],
      { enabled: true, now: NOW, truncated: false }
    );
    expect(done.items[0]).toMatchObject({ awaitingReason: false, declineReason: "Away", pcoStatus: "D", state: "declined" });
  });

  it("ignores history for assignments not on the board", () => {
    const b = buildNotifyBoard([A("1")], [msg("2", "out", "request", "sent", "2026-12-02T08:00:00Z")], [], {
      enabled: true,
      now: NOW,
      truncated: false,
    });
    expect(b.items).toHaveLength(1);
    expect(b.items[0].request).toBeNull();
  });
});

describe("board state", () => {
  const one = (a: ReturnType<typeof A>, m: ReturnType<typeof msg>[] = [], w: Parameters<typeof buildNotifyBoard>[2] = []) =>
    buildNotifyBoard([a], m, w, { enabled: true, now: NOW, truncated: false }).items[0].state;
  it("maps sent, failed and unconfirmed rows", () => {
    expect(one(A("1"), [msg("1", "out", "request", "delivered", "2026-12-02T08:00:00Z")])).toBe("messaged");
    expect(one(A("1"), [msg("1", "out", "request", "failed", "2026-12-02T08:00:00Z")])).toBe("failed");
    expect(
      one(A("1"), [msg("1", "in", "accept", "processed", "2026-12-02T09:00:00Z")], [
        { assignment_id: "1", action: "accept", status: "unconfirmed", requested_at: "2026-12-02T09:00:01Z", confirmed_at: null },
      ])
    ).toBe("failed");
  });
});

describe("parseBoardPlanId", () => {
  it("accepts digits or nothing", () => {
    expect(parseBoardPlanId(null)).toEqual({ ok: true, planId: null });
    expect(parseBoardPlanId("")).toEqual({ ok: true, planId: null });
    expect(parseBoardPlanId("12345")).toEqual({ ok: true, planId: "12345" });
    for (const bad of ["1,2", "../1", "1 OR 1=1", "%31", "abc", "1".repeat(21)]) expect(parseBoardPlanId(bad)).toEqual({ ok: false });
  });
});

type Call = { table: string; ops: Array<[string, unknown[]]> };
function fakeClient(results: Record<string, { data?: unknown[]; error?: { code: string } | null }>) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "eq", "is", "gte", "in", "order", "limit"]) {
        builder[op] = (...args: unknown[]) => {
          call.ops.push([op, args]);
          return builder;
        };
      }
      builder.then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: results[table]?.data ?? [], error: results[table]?.error ?? null });
      return builder;
    },
  };
  return { client, calls };
}

describe("loadNotifyBoard", () => {
  it("reads only this org's live, upcoming rows and their history", async () => {
    const { client, calls } = fakeClient({
      missio_pco_assignments: { data: [A("1")] },
      missio_pco_wa_messages: { data: [msg("1", "out", "request", "sent", "2026-12-02T08:00:00Z")] },
      missio_pco_writebacks: { data: [] },
    });
    const b = await loadNotifyBoard(client, "org-m", { planId: "700", now: NOW, enabled: false });
    expect(b.items[0].request?.status).toBe("sent");
    const a = calls.find((c) => c.table === "missio_pco_assignments")!;
    expect(a.ops).toContainEqual(["eq", ["org_id", "org-m"]]);
    expect(a.ops).toContainEqual(["is", ["removed_from_pco_at", null]]);
    expect(a.ops).toContainEqual(["eq", ["plan_id", "700"]]);
    expect(a.ops).toContainEqual(["gte", ["plan_starts_at", "2026-12-02T22:00:00.000Z"]]);
    expect(a.ops).toContainEqual(["limit", [501]]);
    for (const t of ["missio_pco_wa_messages", "missio_pco_writebacks"]) {
      const c = calls.find((x) => x.table === t)!;
      expect(c.ops).toContainEqual(["eq", ["org_id", "org-m"]]);
      expect(c.ops).toContainEqual(["in", ["assignment_id", ["1"]]]);
    }
  });

  it("skips the history reads when there are no rows", async () => {
    const { client, calls } = fakeClient({});
    const b = await loadNotifyBoard(client, "org-m", { now: NOW, enabled: false });
    expect(b.items).toEqual([]);
    expect(calls.map((c) => c.table)).toEqual(["missio_pco_assignments"]);
  });

  it("marks a cut list as truncated", async () => {
    const rows = Array.from({ length: 501 }, (_, i) => A(String(i)));
    const { client } = fakeClient({ missio_pco_assignments: { data: rows } });
    const b = await loadNotifyBoard(client, "org-m", { now: NOW, enabled: false });
    expect(b.truncated).toBe(true);
    expect(b.items).toHaveLength(500);
  });

  it("throws on a DB error instead of returning an empty board", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeClient({ missio_pco_assignments: { data: [A("1")] }, missio_pco_writebacks: { error: { code: "42501" } } });
    await expect(loadNotifyBoard(client, "org-m", { now: NOW })).rejects.toThrow("notify_board_unavailable");
  });
});

describe("GET /api/missio/sundays/notify", () => {
  const req = (q = "") => new Request(`https://hub.test/api/missio/sundays/notify${q}`);
  beforeEach(() => {
    h.roles = [];
    h.active = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("is pastors and team leaders, the roster audience, and passes refusals straight through", async () => {
    h.access = { response: NextResponse.json({ code: "forbidden" }, { status: 403 }) };
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(h.roles).toEqual([MISSIO_NOTIFY_BOARD_ROLES]);
    expect(MISSIO_NOTIFY_BOARD_ROLES).toEqual(["pastor", "team_leader"]);
  });

  it("refuses a deactivated pastor before any read", async () => {
    const { client, calls } = fakeClient({});
    h.access = { user: { id: "u" }, orgId: "org-m", roles: ["pastor"], supabase: client };
    h.active = false;
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("rejects a non-numeric plan with 400 and no reads", async () => {
    const { client, calls } = fakeClient({});
    h.access = { user: { id: "u" }, orgId: "org-m", roles: ["pastor"], supabase: client };
    const res = await GET(req("?plan=1,2"));
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("returns the board, never cached", async () => {
    const { client } = fakeClient({ missio_pco_assignments: { data: [A("1")] } });
    h.access = { user: { id: "u" }, orgId: "org-m", roles: ["pastor"], supabase: client };
    const res = await GET(req("?plan=700"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.enabled).toBe(false);
  });

  it("gives 500 on a DB error", async () => {
    const { client } = fakeClient({ missio_pco_assignments: { error: { code: "XX000" } } });
    h.access = { user: { id: "u" }, orgId: "org-m", roles: ["pastor"], supabase: client };
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("server_error");
  });
});

describe("board audience", () => {
  it("drops coaches and house church leaders (Jack, 30 Nov 2026)", () => {
    for (const role of ["coach", "house_church_leader", "finance", "admin"]) {
      expect((MISSIO_NOTIFY_BOARD_ROLES as readonly string[]).includes(role)).toBe(false);
    }
  });
});

describe("board state: writebacks (Review nits)", () => {
  const one = (m: ReturnType<typeof msg>[], w: Parameters<typeof buildNotifyBoard>[2]) =>
    buildNotifyBoard([A("1")], m, w, { enabled: true, now: NOW, truncated: false }).items[0].state;
  it("a pending writeback is in flight, not failed", () => {
    expect(
      one([msg("1", "out", "request", "delivered", "2026-12-02T08:00:00Z"), msg("1", "in", "accept", "processed", "2026-12-02T09:00:00Z")], [
        { assignment_id: "1", action: "accept", status: "pending", requested_at: "2026-12-02T09:00:01Z", confirmed_at: null },
      ])
    ).toBe("messaged");
  });
  it("an old failed writeback doesn't outrank a newer request", () => {
    expect(
      one([msg("1", "out", "request", "delivered", "2026-12-03T08:00:00Z")], [
        { assignment_id: "1", action: "accept", status: "failed", requested_at: "2026-12-02T09:00:01Z", confirmed_at: null },
      ])
    ).toBe("messaged");
  });
});
