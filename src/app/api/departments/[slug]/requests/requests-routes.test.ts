import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { createDeskDb, type DeskDb, type Row } from "@/lib/departments/testing-desk-db";

const MEDIA = "11111111-1111-4111-8111-111111111111";
const OPS = "55555555-5555-4555-8555-555555555555";
const LEADER = "77777777-7777-4777-8777-777777777777";
const MEMBER = "88888888-8888-4888-8888-888888888888";
const OUTSIDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const INACTIVE = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const R1 = "a1111111-1111-4111-8111-111111111111";
const R2 = "a2222222-2222-4222-8222-222222222222";
const R3 = "a3333333-3333-4333-8333-333333333333";
const PW = "22222222-2222-4222-8222-222222222222";

type Kind = "leader" | "member" | "outsider" | "inactive" | "anon";

const h = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  posts: [] as { channel: string; text: string }[],
  postFails: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => (h.db as DeskDb).client(h.userId),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => (h.db as DeskDb).client(null),
}));
vi.mock("@/services/audit", () => ({ createAuditLog: async () => undefined }));
vi.mock("@/lib/slack/client", () => ({
  postMessage: async (args: { channel: string; text: string }) => {
    if (h.postFails) throw new Error("slack down");
    h.posts.push({ channel: args.channel, text: args.text });
    return { ok: true };
  },
}));
vi.mock("@/lib/departments/internal/open", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/departments/internal/open")>();
  const departments: Record<string, Row> = {
    media: { id: MEDIA, slug: "media", name: "Media", is_active: true, ministry_type: "main" },
    operations: { id: OPS, slug: "operations", name: "Operations", is_active: true, ministry_type: "main" },
  };
  const kindOf = (id: string | null): Kind =>
    id === LEADER ? "leader" : id === MEMBER ? "member" : id === INACTIVE ? "inactive" : id ? "outsider" : "anon";
  return {
    ...actual,
    resolveHome: async (_c: unknown, slug: string) => ({ data: departments[slug] ?? null, error: null }),
    openDepartment: async (slug: string) => {
      const kind = kindOf(h.userId);
      if (kind === "anon") return { response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
      if (kind === "inactive") return { response: NextResponse.json({ error: "Not authorized" }, { status: 403 }) };
      const department = departments[slug];
      if (!department) return { response: NextResponse.json({ error: "Department not found" }, { status: 404 }) };
      const detail = kind === "leader" || kind === "member";
      if (!detail) return { response: NextResponse.json({ error: "Department not found" }, { status: 404 }) };
      const db = h.db as DeskDb;
      return {
        supabase: db.client(h.userId),
        admin: db.client(null),
        userId: h.userId,
        department,
        access: {
          canSeeDepartmentDetail: true,
          canSeeBudget: kind === "leader",
          canEditBudget: kind === "leader",
          canEditRocks: kind === "leader",
          canSeePeopleEmails: kind === "leader",
        },
      };
    },
  };
});

const { GET, POST } = await import("./route");
const { PATCH } = await import("./[id]/route");
const { GET: MY } = await import("../../../services/my-requests/route");

function seed(): DeskDb {
  const db = createDeskDb({
    staff_ministries: [
      { id: MEDIA, slug: "media", name: "Media" },
      { id: OPS, slug: "operations", name: "Operations" },
      { id: PW, slug: "prayer_and_worship", name: "Prayer & Worship" },
    ],
    staff_ministry_members: [
      { id: "m1", staff_ministry_id: MEDIA, user_id: LEADER, member_role: "leader", status: "active" },
      { id: "m2", staff_ministry_id: MEDIA, user_id: MEMBER, member_role: "member", status: "active" },
    ],
    users: [
      { id: LEADER, first_name: "Hanno", last_name: "Leader", is_active: true },
      { id: MEMBER, first_name: "Amahle", last_name: "Member", is_active: true },
      { id: OUTSIDER, first_name: "Omar", last_name: "Outsider", is_active: true },
      { id: INACTIVE, first_name: "Ian", last_name: "Inactive", is_active: false },
    ],
    department_requests: [
      { id: R1, department_id: MEDIA, requester_id: MEMBER, kind: "general", title: "New banner", details: null, status: "triage", assignee_id: null, source_ref: null, tech_needs_json: null, created_at: "2026-12-20T08:00:00Z", updated_at: "2026-12-20T08:00:00Z" },
      { id: R2, department_id: MEDIA, requester_id: OUTSIDER, kind: "tech_production", title: "Mic for shoot", details: "Two lapel mics", status: "in_progress", assignee_id: LEADER, source_ref: null, tech_needs_json: { items: ["sound"], notes: null }, created_at: "2026-12-21T08:00:00Z", updated_at: "2026-12-21T08:00:00Z" },
      { id: R3, department_id: OPS, requester_id: MEMBER, kind: "building", title: "Fix door", details: null, status: "done", assignee_id: null, source_ref: null, tech_needs_json: null, created_at: "2026-12-19T08:00:00Z", updated_at: "2026-12-22T08:00:00Z" },
    ],
    leave_requests: [
      { id: "l1", department_id: MEDIA, requester_id: MEMBER, status: "pending", start_date: "2026-12-28", end_date: "2026-12-29", created_at: "2026-12-18T08:00:00Z", updated_at: "2026-12-18T08:00:00Z" },
    ],
    venue_bookings: [
      { id: "b1", title: "Team meeting", status: "approved", booking_date: "2026-12-30", requested_by: MEMBER, created_at: "2026-12-17T08:00:00Z", updated_at: "2026-12-23T08:00:00Z" },
    ],
    l10_teams: [
      // Another department's "production" team must not receive the alert (S4).
      { id: "team-media-prod", slug: "production", department_id: MEDIA, is_active: true, slack_channel_id: "C_MEDIA_PROD" },
      { id: "team-prod", slug: "production", department_id: PW, is_active: true, slack_channel_id: "C_PROD" },
    ],
  });
  const members = () => db.tables.staff_ministry_members ?? [];
  db.rpc.dept_is_ministry_member = (args, uid) =>
    members().some((m) => m.staff_ministry_id === args.p_ministry_id && m.user_id === uid && m.status === "active");
  db.rpc.dept_is_ministry_leader = (args, uid) =>
    members().some(
      (m) => m.staff_ministry_id === args.p_ministry_id && m.user_id === uid && m.status === "active" && m.member_role === "leader"
    );
  return db;
}

const db = () => h.db as DeskDb;
const slug = (value: string) => ({ params: Promise.resolve({ slug: value }) });
const rid = (value: string, id: string) => ({ params: Promise.resolve({ slug: value, id }) });
const json = (method: string, body: unknown) =>
  new Request("http://localhost/x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const as = (id: string | null) => {
  h.userId = id;
};
type Listed = { id: string; department_name?: string | null };

beforeEach(() => {
  h.db = seed();
  h.userId = MEMBER;
  h.posts = [];
  h.postFails = false;
  process.env.SLACK_BOT_TOKEN = "xoxb-test";
  delete process.env.DEPARTMENT_TECH_NEEDS_SLACK_CHANNEL_ID;
});

describe("GET /api/departments/[slug]/requests", () => {
  it("lets a leader see the whole department queue, newest first", async () => {
    as(LEADER);
    const res = await GET(new Request("http://localhost/x"), slug("media"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.scope).toBe("department");
    expect(body.canTriage).toBe(true);
    expect(body.requests.map((r: Listed) => r.id)).toEqual([R2, R1]);
    expect(body.page).toEqual({ limit: 50, offset: 0, total: 2 });
    expect(body.requests[0]).toMatchObject({
      title: "Mic for shoot",
      status: "in_progress",
      requester: { id: OUTSIDER, name: "Omar Outsider" },
      assignee: { id: LEADER, name: "Hanno Leader" },
      techNeeds: { items: ["sound"], notes: null },
      department: { slug: "media", name: "Media" },
    });
  });

  it("lets a department member see the queue but not triage", async () => {
    const body = await (await GET(new Request("http://localhost/x"), slug("media"))).json();
    expect(body.scope).toBe("department");
    expect(body.canTriage).toBe(false);
    expect(body.requests).toHaveLength(2);
  });

  it("filters by status, kind and assignee, and pages", async () => {
    as(LEADER);
    const get = async (q: string) => (await GET(new Request(`http://localhost/x?${q}`), slug("media"))).json();
    expect((await get("status=triage")).requests.map((r: Listed) => r.id)).toEqual([R1]);
    expect((await get("kind=tech_production")).requests.map((r: Listed) => r.id)).toEqual([R2]);
    expect((await get(`assigneeId=${LEADER}`)).requests.map((r: Listed) => r.id)).toEqual([R2]);
    const paged = await get("limit=1&offset=1");
    expect(paged.requests.map((r: Listed) => r.id)).toEqual([R1]);
    expect(paged.page).toEqual({ limit: 1, offset: 1, total: 2 });
    expect((await get("scope=mine")).requests.map((r: Listed) => r.id)).toEqual([]);
  });

  it("rejects bad filters", async () => {
    for (const q of ["status=open", "limit=0", "limit=500", "offset=-1", "assigneeId=nope", "kind=Bad-Kind", "scope=all"]) {
      const res = await GET(new Request(`http://localhost/x?${q}`), slug("media"));
      expect(res.status, q).toBe(400);
    }
  });

  it("shows an outsider only their own requests in that department", async () => {
    as(OUTSIDER);
    const body = await (await GET(new Request("http://localhost/x"), slug("media"))).json();
    expect(body.scope).toBe("mine");
    expect(body.requests.map((r: Listed) => r.id)).toEqual([R2]);
  });

  it("returns 401 signed out, 403 inactive, 404 unknown department", async () => {
    as(null);
    expect((await GET(new Request("http://localhost/x"), slug("media"))).status).toBe(401);
    as(INACTIVE);
    expect((await GET(new Request("http://localhost/x"), slug("media"))).status).toBe(403);
    as(LEADER);
    expect((await GET(new Request("http://localhost/x"), slug("nowhere"))).status).toBe(404);
  });

  it("returns an empty list when department_requests is not there yet", async () => {
    db().missing.add("department_requests");
    const res = await GET(new Request("http://localhost/x"), slug("media"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ requests: [], available: false });
  });
});

describe("POST /api/departments/[slug]/requests", () => {
  it("creates a request in triage for a member", async () => {
    const res = await POST(json("POST", { kind: "gear_hire", title: "  Camera bag ", details: "For Friday" }), slug("media"));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.request).toMatchObject({ kind: "gear_hire", title: "Camera bag", status: "triage", details: "For Friday" });
    expect(body.request.requester.id).toBe(MEMBER);
    expect(h.posts).toHaveLength(0);
  });

  it("lets an outsider file a request with a department", async () => {
    as(OUTSIDER);
    const res = await POST(json("POST", { title: "Poster for Sunday" }), slug("media"));
    expect(res.status).toBe(201);
    expect((await res.json()).request.kind).toBe("general");
  });

  it("validates the payload and auth", async () => {
    expect((await POST(json("POST", { title: "" }), slug("media"))).status).toBe(400);
    expect((await POST(json("POST", { title: "x", kind: "Bad Kind" }), slug("media"))).status).toBe(400);
    expect((await POST(json("POST", { title: "x", techNeeds: 5 }), slug("media"))).status).toBe(400);
    expect((await POST(new Request("http://localhost/x", { method: "POST", body: "{" }), slug("media"))).status).toBe(400);
    as(null);
    expect((await POST(json("POST", { title: "x" }), slug("media"))).status).toBe(401);
  });

  it("sends a Slack alert to the Production channel when tech needs are included", async () => {
    const res = await POST(
      json("POST", {
        kind: "space_booking",
        title: "Youth night <hall> & stage",
        techNeeds: { items: ["sound", "projection"], notes: "Need <2> mics" },
        sourceRef: "booking:b1",
      }),
      slug("operations")
    );
    expect(res.status).toBe(201);
    expect(h.posts).toHaveLength(1);
    expect(h.posts[0].channel).toBe("C_PROD");
    expect(h.posts[0].text).toContain("Youth night &lt;hall&gt; &amp; stage");
    expect(h.posts[0].text).toContain("Need &lt;2&gt; mics");
    expect(h.posts[0].text).toContain("Needs: sound, projection");
  });

  it("uses the env channel over the Production team channel", async () => {
    process.env.DEPARTMENT_TECH_NEEDS_SLACK_CHANNEL_ID = "C_ENV";
    const res = await POST(json("POST", { title: "Stage help", techNeeds: true }), slug("media"));
    expect(res.status).toBe(201);
    expect(h.posts.map((x) => x.channel)).toEqual(["C_ENV"]);
  });

  it("still creates the request when Slack fails", async () => {
    h.postFails = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await POST(json("POST", { title: "Stage help", techNeeds: ["sound"] }), slug("media"));
    expect(res.status).toBe(201);
    spy.mockRestore();
  });

  it("skips the alert when no channel is configured", async () => {
    db().tables.l10_teams = [];
    const res = await POST(json("POST", { title: "Stage help", techNeeds: true }), slug("media"));
    expect(res.status).toBe(201);
    expect(h.posts).toHaveLength(0);
  });

  it("stores {} (not null) when a request has no tech needs, for the NOT NULL column in migration 534", async () => {
    const res = await POST(json("POST", { title: "No tech needed" }), slug("media"));
    expect(res.status).toBe(201);
    const rows = db().tables.department_requests ?? [];
    const made = rows.find((r) => r.title === "No tech needed");
    expect(made?.tech_needs_json).toEqual({});
    expect(typeof made?.tech_needs_json).toBe("object");
    expect(made?.tech_needs_json).not.toBeNull();
    expect((await res.json()).request.techNeeds).toBeNull();

    const res2 = await POST(json("POST", { title: "Empty list", techNeeds: [] }), slug("media"));
    expect(res2.status).toBe(201);
    expect((db().tables.department_requests ?? []).find((r) => r.title === "Empty list")?.tech_needs_json).toEqual({});
  });

  it("stores {} when tech needs are cleared on PATCH", async () => {
    as(LEADER);
    const res = await PATCH(json("PATCH", { techNeeds: null }), rid("media", R2));
    expect(res.status).toBe(200);
    expect((db().tables.department_requests ?? []).find((r) => r.id === R2)?.tech_needs_json).toEqual({});
    expect((await res.json()).request.techNeeds).toBeNull();
  });

  it("answers 503 on create when the table is not there yet", async () => {
    db().missing.add("department_requests");
    expect((await POST(json("POST", { title: "x" }), slug("media"))).status).toBe(503);
  });
});

describe("PATCH /api/departments/[slug]/requests/[id]", () => {
  it("lets a leader assign and move to in progress", async () => {
    as(LEADER);
    const res = await PATCH(json("PATCH", { assigneeId: MEMBER }), rid("media", R1));
    expect(res.status).toBe(200);
    expect((await res.json()).request).toMatchObject({ status: "in_progress", assignee: { id: MEMBER } });
  });

  it("lets a leader set status and clear the assignee", async () => {
    as(LEADER);
    const res = await PATCH(json("PATCH", { status: "done", assigneeId: null }), rid("media", R2));
    expect((await res.json()).request).toMatchObject({ status: "done", assignee: null });
  });

  it("refuses an assignee who is not an active department member", async () => {
    as(LEADER);
    expect((await PATCH(json("PATCH", { assigneeId: OUTSIDER }), rid("media", R1))).status).toBe(400);
  });

  it("does not let a member triage", async () => {
    expect((await PATCH(json("PATCH", { status: "done" }), rid("media", R1))).status).toBe(403);
  });

  it("lets the requester edit details while in triage", async () => {
    const res = await PATCH(json("PATCH", { details: "Bigger banner" }), rid("media", R1));
    expect(res.status).toBe(200);
    expect((await res.json()).request.details).toBe("Bigger banner");
  });

  it("hides another person's request from an outsider", async () => {
    as(OUTSIDER);
    expect((await PATCH(json("PATCH", { details: "x" }), rid("media", R1))).status).toBe(404);
  });

  it("alerts when tech needs are added later", async () => {
    as(LEADER);
    const res = await PATCH(json("PATCH", { techNeeds: { items: ["livestream"] } }), rid("media", R1));
    expect(res.status).toBe(200);
    expect(h.posts).toHaveLength(1);
  });

  it("does not alert again when tech needs were already set", async () => {
    as(LEADER);
    await PATCH(json("PATCH", { techNeeds: { items: ["sound", "lights"] } }), rid("media", R2));
    expect(h.posts).toHaveLength(0);
  });

  it("validates id, body and status", async () => {
    as(LEADER);
    expect((await PATCH(json("PATCH", { status: "done" }), rid("media", "nope"))).status).toBe(404);
    expect((await PATCH(json("PATCH", {}), rid("media", R1))).status).toBe(400);
    expect((await PATCH(json("PATCH", { status: "closed" }), rid("media", R1))).status).toBe(400);
    expect((await PATCH(json("PATCH", { status: "done" }), rid("media", "a9999999-9999-4999-8999-999999999999"))).status).toBe(404);
  });
});

describe("GET /api/services/my-requests", () => {
  it("returns the caller's own requests across sources, newest change first", async () => {
    const res = await MY();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.requests.map((r: { key: string }) => r.key)).toEqual([
      "space_booking:b1",
      "department_request:" + R3,
      "department_request:" + R1,
      "leave:l1",
    ]);
    expect(body.counts).toEqual({ total: 4, open: 2 });
    expect(body.unavailableSources).toEqual([]);
    expect(body.requests.find((r: Listed) => r.id === R3).department).toEqual({ slug: "operations", name: "Operations" });
  });

  it("also returns the snake_case aliases the #897 services portal reads", async () => {
    const body = await (await MY()).json();
    const keys = body.requests.map((r: { key: string }) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of body.requests as { createdAt: string | null; created_at: string | null; department: { name: string } | null; department_name: string | null }[]) {
      expect(r.created_at).toBe(r.createdAt);
      expect(r.department_name).toBe(r.department?.name ?? null);
    }
    expect(body.requests.find((r: Listed) => r.id === R3).department_name).toBe("Operations");
  });

  it("still lists leave and bookings before department_requests exists", async () => {
    db().missing.add("department_requests");
    const body = await (await MY()).json();
    expect(body.unavailableSources).toEqual(["department_request"]);
    expect(body.requests).toHaveLength(2);
  });

  it("returns 401 signed out and 403 inactive", async () => {
    as(null);
    expect((await MY()).status).toBe(401);
    as(INACTIVE);
    expect((await MY()).status).toBe(403);
  });
});
