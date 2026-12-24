import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import type { MemoryDb, Rls, Row } from "@/lib/l10/testing/memory-db";
import {
  COOK,
  DEPT_LEAD,
  DEPT_ROCK,
  GROUNDS,
  LEAD,
  LIVE,
  LIVE_ONLY,
  OPS_ID,
  OPS_SLUG,
  OUTSIDER,
  PRODUCTION,
  ROCK,
  SINGER,
  l10Rls,
  makeWorld,
} from "@/lib/l10/testing/world";

const h = vi.hoisted(() => ({
  userId: null as string | null,
  db: null as unknown as MemoryDb,
}));

vi.mock("@/lib/departments/internal/open", () => ({
  isOpened: (r: object) => !("response" in r),
  openDepartment: async (slug: string) => {
    if (!h.userId) return { response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
    const dept = h.db.tables.staff_ministries.find((d) => d.slug === slug);
    if (h.userId === OUTSIDER || !dept) return { response: NextResponse.json({ error: "Department not found" }, { status: 404 }) };
    return {
      supabase: h.db.client({ userId: h.userId, rls: v2Rls(h.db.tables) }),
      admin: h.db.client(),
      userId: h.userId,
      department: { id: dept.id, slug: dept.slug },
      access: {},
    };
  },
}));
vi.mock("@/services/audit", () => ({ createAuditLog: vi.fn(async () => ({ error: null })) }));

/**
 * 416's RLS plus 535's: milestones follow their rock's team; cascading
 * messages are read by the sending team or members of the target department
 * (base-wide: anyone signed in), and deleted by the author or a manager.
 * Department membership is approximated by being on one of its teams.
 */
function v2Rls(tables: Record<string, Row[]>): Rls {
  const base = l10Rls(tables);
  const teamOfRock = (rockId: unknown) => (tables.rocks ?? []).find((r) => r.id === rockId)?.team_id;
  const deptOfTeam = (teamId: unknown) => (tables.l10_teams ?? []).find((t) => t.id === teamId)?.department_id;
  const inDept = (deptId: unknown, uid: string | null) =>
    !!uid &&
    (tables.l10_team_members ?? []).some(
      (m) => m.profile_id === uid && deptOfTeam(m.team_id) === deptId
    );
  const access = (teamId: unknown, uid: string | null) => base.read("l10_todos", { team_id: teamId }, uid);
  const manage = (teamId: unknown, uid: string | null) => base.rpc?.("l10_can_manage_team", { p_team_id: teamId }, uid) === true;
  return {
    read: (table, row, uid) => {
      if (table === "l10_rock_milestones") return access(teamOfRock(row.rock_id), uid);
      if (table === "l10_cascading_messages") {
        if (access(row.from_team_id, uid)) return true;
        if (row.target_department_id == null) return !!uid;
        return inDept(row.target_department_id, uid);
      }
      return base.read(table, row, uid);
    },
    write: (table, row, uid) => {
      if (table === "l10_rock_milestones") return access(teamOfRock(row.rock_id), uid);
      if (table === "l10_cascading_messages") return access(row.from_team_id, uid) || manage(row.from_team_id, uid);
      return base.write(table, row, uid);
    },
    rpc: base.rpc,
  };
}

const { GET: scorecard } = await import("./teams/[teamId]/scorecard/history/route");
const { GET: teamRocks } = await import("./teams/[teamId]/rocks/milestones/route");
const { GET: listMs, POST: createMs } = await import("./teams/[teamId]/rocks/[rockId]/milestones/route");
const { PATCH: patchMs, DELETE: deleteMs } = await import("./teams/[teamId]/rocks/[rockId]/milestones/[milestoneId]/route");
const { GET: listCasc, POST: createCasc } = await import("./teams/[teamId]/meetings/[meetingId]/cascading-messages/route");
const { DELETE: deleteCasc } = await import("./teams/[teamId]/meetings/[meetingId]/cascading-messages/[messageId]/route");
const { GET: incoming } = await import("./cascading-messages/route");
const { GET: history } = await import("./teams/[teamId]/meetings/history/route");

const json = (body: unknown, method = "POST") =>
  new Request("http://localhost/x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const get = (q = "") => new Request(`http://localhost/x${q}`);
type P = { slug: string; teamId: string; rockId: string; milestoneId: string; meetingId: string; messageId: string };
const p = (v: Partial<P> & { slug?: string }) => ({ params: Promise.resolve({ slug: "prayer_and_worship", teamId: PRODUCTION, ...v } as P) });

const M1 = "00000000-0000-4000-8000-00000000f001";
const MEAS_A = "00000000-0000-4000-8000-00000000a001";
const MEAS_B = "00000000-0000-4000-8000-00000000a002";

function meeting(id: string, team: string, started: string, ended: string | null) {
  return { id, team_id: team, started_at: started, ended_at: ended, facilitator_id: null, notes: null, segment_timings: {} };
}

beforeEach(() => {
  h.db = makeWorld({
    l10_rock_milestones: [],
    l10_cascading_messages: [],
    l10_measurables: [
      { id: MEAS_A, team_id: PRODUCTION, title: "Services run", owner_id: LEAD, unit: "number", goal_value: 4, goal_direction: "at_least", sort_order: 1, is_active: true },
      { id: MEAS_B, team_id: PRODUCTION, title: "Incidents", owner_id: null, unit: "number", goal_value: "2", goal_direction: "at_most", sort_order: 2, is_active: true },
      { id: "00000000-0000-4000-8000-00000000a003", team_id: PRODUCTION, title: "Retired", owner_id: null, unit: "number", goal_value: 1, goal_direction: "at_least", sort_order: 3, is_active: false },
      { id: "00000000-0000-4000-8000-00000000a004", team_id: LIVE, title: "Live only", owner_id: null, unit: "number", goal_value: 1, goal_direction: "at_least", sort_order: 1, is_active: true },
    ],
    l10_measurable_values: [
      { id: "v1", team_id: PRODUCTION, measurable_id: MEAS_A, week_start: "2026-12-21", value: 5, note: null, entered_by: LEAD },
      { id: "v2", team_id: PRODUCTION, measurable_id: MEAS_A, week_start: "2026-12-14", value: 3, note: "short", entered_by: LEAD },
      { id: "v3", team_id: PRODUCTION, measurable_id: MEAS_A, week_start: "2026-09-28", value: 4, note: null, entered_by: LEAD },
      { id: "v4", team_id: PRODUCTION, measurable_id: MEAS_A, week_start: "2026-09-21", value: 9, note: null, entered_by: LEAD },
      { id: "v5", team_id: PRODUCTION, measurable_id: MEAS_B, week_start: "2026-12-21", value: "3", note: null, entered_by: null },
    ],
  });
  h.userId = SINGER;
});

describe("access guards", () => {
  it("refuses signed-out callers and hides the team from outsiders and non-members", async () => {
    h.userId = null;
    expect((await scorecard(get(), p({}))).status).toBe(401);
    h.userId = OUTSIDER;
    expect((await scorecard(get(), p({}))).status).toBe(404);
    h.userId = LIVE_ONLY;
    expect((await scorecard(get(), p({}))).status).toBe(404);
    expect((await teamRocks(get(), p({}))).status).toBe(404);
    expect((await listMs(get(), p({ rockId: ROCK }))).status).toBe(404);
    expect((await createMs(json({ title: "x" }), p({ rockId: ROCK }))).status).toBe(404);
    expect((await history(get(), p({}))).status).toBe(404);
    // Incoming messages are department-level: a P&W member not on Production may read P&W's inbox.
    expect((await incoming(get(), { params: Promise.resolve({ slug: "prayer_and_worship" }) })).status).toBe(200);
    h.userId = LIVE_ONLY;
    expect(h.db.tables.l10_rock_milestones).toHaveLength(0);
  });

  it("lets an overseer who is on no team read", async () => {
    h.userId = DEPT_LEAD;
    expect((await scorecard(get("?end=2026-12-23"), p({}))).status).toBe(200);
  });
});

describe("scorecard history", () => {
  it("returns 13 rolling weeks per measurable with status, sparkline, owner and stats", async () => {
    const res = await scorecard(get("?end=2026-12-23"), p({}));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.weeks).toHaveLength(13);
    expect(body.weeks[0]).toBe("2026-09-28");
    expect(body.current_week).toBe("2026-12-21");
    expect(body.measurables.map((m: { id: string }) => m.id)).toEqual([MEAS_A, MEAS_B]);

    const a = body.measurables[0];
    expect(a.owner).toMatchObject({ id: LEAD, name: "Thandi M" });
    expect(a.sparkline).toHaveLength(13);
    expect(a.sparkline[0]).toBe(4); // 2026-09-28 is inside; 2026-09-21 is not
    expect(a.sparkline).not.toContain(9);
    expect(a.entries[12]).toMatchObject({ week_start: "2026-12-21", value: 5, goal: 4, status: "on_track" });
    expect(a.entries[11]).toMatchObject({ week_start: "2026-12-14", value: 3, status: "off_track", note: "short" });
    expect(a.entries[5].status).toBe("missing");
    expect(a.stats).toMatchObject({ entered_count: 3, on_track_count: 2, off_track_count: 1, hit_rate_percent: 67, trend: "up", change: 2 });

    const b = body.measurables[1];
    expect(b.owner).toBeNull();
    expect(b.goal_value).toBe(2);
    expect(b.current).toMatchObject({ value: 3, status: "off_track" }); // at_most 2
  });

  it("supports a custom weeks window and retired measurables, and rejects bad windows", async () => {
    const four = await (await scorecard(get("?weeks=4&end=2026-12-23&all=1"), p({}))).json();
    expect(four.weeks).toEqual(["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(four.measurables).toHaveLength(3);
    expect((await scorecard(get("?weeks=27"), p({}))).status).toBe(400);
    expect((await scorecard(get("?weeks=0"), p({}))).status).toBe(400);
  });
});

describe("rock milestones", () => {
  it("creates, lists, toggles, edits and deletes milestones with completion", async () => {
    const c1 = await createMs(json({ title: "Draft plot", due_on: "2026-12-10" }), p({ rockId: ROCK }));
    expect(c1.status).toBe(200);
    const m1 = (await c1.json()).milestone;
    expect(m1).toMatchObject({ rock_id: ROCK, title: "Draft plot", done: false, done_at: null, created_by: SINGER });
    const c2 = await createMs(json({ title: "Print plot", due_on: "2026-12-01", done: true }), p({ rockId: ROCK }));
    expect((await c2.json()).progress).toEqual({ completedCount: 1, totalCount: 2, percentComplete: 50 });

    const listed = await (await listMs(get(), p({ rockId: ROCK }))).json();
    expect(listed.milestones.map((m: { title: string }) => m.title)).toEqual(["Print plot", "Draft plot"]); // by due date

    const toggled = await patchMs(json({ done: true }, "PATCH"), p({ rockId: ROCK, milestoneId: m1.id }));
    const tb = await toggled.json();
    expect(tb.milestone.done).toBe(true);
    expect(tb.milestone.done_at).toBeTruthy();
    expect(tb.progress.percentComplete).toBe(100);

    const edited = await patchMs(json({ title: "Draft stage plot", due_on: null, done: false }, "PATCH"), p({ rockId: ROCK, milestoneId: m1.id }));
    const eb = await edited.json();
    expect(eb.milestone).toMatchObject({ title: "Draft stage plot", due_on: null, done: false, done_at: null });
    expect(eb.progress).toEqual({ completedCount: 1, totalCount: 2, percentComplete: 50 });

    const del = await deleteMs(get(), p({ rockId: ROCK, milestoneId: m1.id }));
    expect(await del.json()).toEqual({ success: true, progress: { completedCount: 1, totalCount: 1, percentComplete: 100 } });
    expect((await deleteMs(get(), p({ rockId: ROCK, milestoneId: m1.id }))).status).toBe(404);
  });

  it("lists the team's rocks with milestones, and refuses bad bodies and foreign rocks", async () => {
    await createMs(json({ title: "One" }), p({ rockId: ROCK }));
    const team = await (await teamRocks(get("?quarter=2026-Q4"), p({}))).json();
    expect(team.rocks).toHaveLength(1);
    expect(team.rocks[0].rock.id).toBe(ROCK);
    expect(team.rocks[0].progress).toEqual({ completedCount: 0, totalCount: 1, percentComplete: 0 });
    expect((await teamRocks(get("?quarter=soon"), p({}))).status).toBe(400);

    expect((await createMs(json({ title: "" }), p({ rockId: ROCK }))).status).toBe(400);
    expect((await createMs(json({ title: "x", due_on: "10/12/2026" }), p({ rockId: ROCK }))).status).toBe(400);
    expect((await listMs(get(), p({ rockId: DEPT_ROCK }))).status).toBe(404); // department rock, not a team rock
    const other = await createMs(json({ title: "x" }), p({ rockId: ROCK }));
    const mid = (await other.json()).milestone.id;
    expect((await patchMs(json({}, "PATCH"), p({ rockId: ROCK, milestoneId: mid }))).status).toBe(400);
    expect((await patchMs(json({ done: true }, "PATCH"), p({ rockId: ROCK, milestoneId: M1 }))).status).toBe(404);
  });

  it("answers 503 l10_v2_schema_pending while the milestones table is missing", async () => {
    const client = h.db.client;
    h.db.client = (opts) => {
      const c = client(opts) as { from: (t: string) => unknown };
      return {
        ...c,
        from: (t: string) =>
          t === "l10_rock_milestones"
            ? missingTable()
            : c.from(t),
      };
    };
    const res = await listMs(get(), p({ rockId: ROCK }));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("l10_v2_schema_pending");
  });
});

function missingTable() {
  const result = { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.l10_rock_milestones' in the schema cache" } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b: any = new Proxy(
    {},
    {
      get: (_t, prop) => (prop === "then" ? (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok) : () => b),
    }
  );
  return b;
}

describe("cascading messages", () => {
  const RUN = "00000000-0000-4000-8000-00000000e101";
  const ENDED = "00000000-0000-4000-8000-00000000e102";
  const GROUNDS_MEETING = "00000000-0000-4000-8000-00000000e103";

  beforeEach(() => {
    h.db.tables.l10_meetings.push(
      meeting(RUN, PRODUCTION, "2026-12-22T07:00:00Z", null),
      meeting(ENDED, PRODUCTION, "2026-12-15T07:00:00Z", "2026-12-15T08:30:00Z"),
      meeting(GROUNDS_MEETING, GROUNDS, "2026-12-16T07:00:00Z", "2026-12-16T08:00:00Z")
    );
  });

  it("records messages during a meeting and at conclude, and lists them", async () => {
    const one = await createCasc(json({ target_department_id: OPS_ID, message: "Need a van on Sunday" }), p({ meetingId: RUN }));
    expect(one.status).toBe(200);
    const created = (await one.json()).cascading_messages;
    expect(created[0]).toMatchObject({ meeting_id: RUN, from_team_id: PRODUCTION, target_department_id: OPS_ID, created_by: SINGER, base_wide: false });
    expect(created[0].target_department).toMatchObject({ id: OPS_ID, slug: OPS_SLUG });

    const batch = await createCasc(
      json({ messages: [{ target_department_id: OPS_ID, message: "Keys" }, { target_department_id: null, message: "Thanks all" }] }),
      p({ meetingId: ENDED })
    );
    expect(batch.status).toBe(200);
    const listed = await (await listCasc(get(), p({ meetingId: ENDED }))).json();
    expect(listed.cascading_messages.map((m: { message: string }) => m.message)).toEqual(["Keys", "Thanks all"]);
    expect(listed.cascading_messages[1]).toMatchObject({ base_wide: true, target_department: null });
    expect(listed.meeting.ended_at).toBeTruthy();
  });

  it("shows a target department its incoming messages, including base-wide ones", async () => {
    await createCasc(json({ target_department_id: OPS_ID, message: "For ops" }), p({ meetingId: ENDED }));
    await createCasc(json({ target_department_id: null, message: "For everyone" }), p({ meetingId: ENDED }));
    h.userId = COOK; // Operations member, not on Production
    const ops = { params: Promise.resolve({ slug: OPS_SLUG }) };
    const body = await (await incoming(get(), ops)).json();
    expect(body.cascading_messages.map((m: { message: string }) => m.message).sort()).toEqual(["For everyone", "For ops"]);
    // 416 lets only a team's members and overseers read the team row, so a reader in
    // another department gets from_team null; from_team_id is always on the message.
    const forOps = body.cascading_messages.find((m: { message: string }) => m.message === "For ops");
    expect(forOps.from_team_id).toBe(PRODUCTION);
    expect(forOps.from_team).toBeNull();
    const only = await (await incoming(get("?base_wide=0"), ops)).json();
    expect(only.cascading_messages.map((m: { message: string }) => m.message)).toEqual(["For ops"]);

    // P&W sees the base-wide message but not the one sent to Operations.
    h.userId = LIVE_ONLY;
    const pw = await (await incoming(get(), { params: Promise.resolve({ slug: "prayer_and_worship" }) })).json();
    expect(pw.cascading_messages.map((m: { message: string }) => m.message)).toEqual(["For everyone"]);
  });

  it("validates input, checks the meeting belongs to the team, and limits deletes to the author or a manager", async () => {
    expect((await createCasc(json({ target_department_id: OPS_ID, message: "" }), p({ meetingId: RUN }))).status).toBe(400);
    expect((await createCasc(json({ target_department_id: M1, message: "x" }), p({ meetingId: RUN }))).status).toBe(400);
    expect((await createCasc(json({ target_department_id: OPS_ID, message: "x" }), p({ meetingId: GROUNDS_MEETING }))).status).toBe(404);

    const mine = (await (await createCasc(json({ target_department_id: OPS_ID, message: "mine" }), p({ meetingId: RUN }))).json()).cascading_messages[0];
    h.userId = "00000000-0000-4000-8000-0000000000c3"; // NOSLACK, another member
    expect((await deleteCasc(get(), p({ meetingId: RUN, messageId: mine.id }))).status).toBe(403);
    h.userId = LEAD; // team leader
    expect((await deleteCasc(get(), p({ meetingId: RUN, messageId: mine.id }))).status).toBe(200);
    expect(h.db.tables.l10_cascading_messages).toHaveLength(0);
  });
});

describe("meeting history", () => {
  const ids = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000e20${n}`);

  beforeEach(() => {
    h.db.tables.l10_meetings.push(
      meeting(ids[0], PRODUCTION, "2026-12-01T07:00:00Z", "2026-12-01T08:30:00Z"),
      meeting(ids[1], PRODUCTION, "2026-12-08T07:00:00Z", "2026-12-08T08:30:00Z"),
      meeting(ids[2], PRODUCTION, "2026-12-15T07:00:00Z", "2026-12-15T08:30:00Z"),
      meeting("00000000-0000-4000-8000-00000000e299", PRODUCTION, "2026-12-22T07:00:00Z", null),
      meeting("00000000-0000-4000-8000-00000000e298", LIVE, "2026-12-15T07:00:00Z", "2026-12-15T08:00:00Z")
    );
    h.db.tables.l10_meeting_attendees.push(
      { id: "a1", team_id: PRODUCTION, meeting_id: ids[2], profile_id: LEAD, rating: 8 },
      { id: "a2", team_id: PRODUCTION, meeting_id: ids[2], profile_id: SINGER, rating: 9 },
      { id: "a3", team_id: PRODUCTION, meeting_id: ids[2], profile_id: "x", rating: null },
      { id: "a4", team_id: PRODUCTION, meeting_id: ids[1], profile_id: LEAD, rating: 6 }
    );
    h.db.tables.l10_todos.push(
      { id: "t1", team_id: PRODUCTION, title: "a", done: true, due_on: "2026-12-20", source_meeting_id: ids[2] },
      { id: "t2", team_id: PRODUCTION, title: "b", done: false, due_on: "2026-12-22", source_meeting_id: ids[2] },
      { id: "t3", team_id: PRODUCTION, title: "c", done: true, due_on: "2026-12-15", source_meeting_id: null },
      { id: "t4", team_id: PRODUCTION, title: "d", done: true, due_on: "2026-12-08", source_meeting_id: null }
    );
    h.db.tables.l10_issues.push(
      { id: "i1", team_id: PRODUCTION, title: "solved here", status: "solved", resolved_meeting_id: ids[2], source_meeting_id: ids[1] },
      { id: "i2", team_id: PRODUCTION, title: "raised here", status: "identified", resolved_meeting_id: null, source_meeting_id: ids[2] }
    );
    h.db.tables.l10_cascading_messages.push({
      id: "c1",
      meeting_id: ids[2],
      from_team_id: PRODUCTION,
      target_department_id: OPS_ID,
      message: "hi",
      created_by: LEAD,
      created_at: "2026-12-15T08:20:00Z",
    });
  });

  it("lists concluded meetings newest first with per-meeting stats and a summary", async () => {
    const res = await history(get(), p({}));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meetings.map((m: { id: string }) => m.id)).toEqual([ids[2], ids[1], ids[0]]);
    const latest = body.meetings[0];
    expect(latest).toMatchObject({
      duration_minutes: 90,
      attendee_count: 3,
      rating_count: 2,
      average_rating: 8.5,
      todos: { total: 3, completed: 2, completion_percent: 67 },
      issues_solved_count: 1,
      issues_raised_count: 1,
      cascading_message_count: 1,
    });
    expect(body.meetings[1].todos).toEqual({ total: 1, completed: 1, completion_percent: 100 });
    expect(body.summary).toMatchObject({
      meetings_counted: 3,
      average_rating: 7.3, // mean of 8.5 and 6
      todo_completion_percent: 75,
      todos_total: 4,
      todos_completed: 3,
      issues_solved: 1,
      cascading_messages: 1,
    });
    expect(body.pagination).toMatchObject({ total: 3, has_more: false, next_cursor: null });
    expect(body.cascading_available).toBe(true);
  });

  it("pages with a cursor or an offset", async () => {
    const first = await (await history(get("?limit=2"), p({}))).json();
    expect(first.meetings.map((m: { id: string }) => m.id)).toEqual([ids[2], ids[1]]);
    expect(first.pagination.has_more).toBe(true);
    const second = await (await history(get(`?limit=2&cursor=${first.pagination.next_cursor}`), p({}))).json();
    expect(second.meetings.map((m: { id: string }) => m.id)).toEqual([ids[0]]);
    expect(second.pagination.has_more).toBe(false);
    expect(second.summary.meetings_counted).toBe(3); // summary covers the whole history
    const off = await (await history(get("?limit=1&offset=1"), p({}))).json();
    expect(off.meetings.map((m: { id: string }) => m.id)).toEqual([ids[1]]);
    expect((await history(get("?cursor=junk"), p({}))).status).toBe(400);
    expect((await history(get("?limit=0"), p({}))).status).toBe(400);
  });
});
