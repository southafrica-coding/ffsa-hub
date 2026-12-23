import { describe, expect, it, vi } from "vitest";
import { createL10V2Api, isSchemaPending, l10V2Paths } from "./v2-api";
import { L10_V2_SCHEMA_PENDING } from "./v2-types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("l10V2Paths", () => {
  it("builds exact PR #901 route paths and query parameters", () => {
    const p = l10V2Paths("worship");
    expect(p.scorecardHistory("team-1", { weeks: 13, end: "2026-12-21", all: true })).toBe(
      "/api/departments/worship/l10/teams/team-1/scorecard/history?weeks=13&end=2026-12-21&all=1"
    );
    expect(p.teamRockMilestones("team-1", "2026-Q4")).toBe(
      "/api/departments/worship/l10/teams/team-1/rocks/milestones?quarter=2026-Q4"
    );
    expect(p.rockMilestones("team-1", "rock-1")).toBe(
      "/api/departments/worship/l10/teams/team-1/rocks/rock-1/milestones"
    );
    expect(p.rockMilestone("team-1", "rock-1", "ms-1")).toBe(
      "/api/departments/worship/l10/teams/team-1/rocks/rock-1/milestones/ms-1"
    );
    expect(p.meetingCascadingMessages("team-1", "meet-1")).toBe(
      "/api/departments/worship/l10/teams/team-1/meetings/meet-1/cascading-messages"
    );
    expect(p.meetingCascadingMessage("team-1", "meet-1", "msg-1")).toBe(
      "/api/departments/worship/l10/teams/team-1/meetings/meet-1/cascading-messages/msg-1"
    );
    expect(p.departmentCascadingMessages({ limit: 20, teamId: "team-2", baseWide: false })).toBe(
      "/api/departments/worship/l10/cascading-messages?limit=20&team_id=team-2&base_wide=0"
    );
    expect(p.meetingHistory("team-1", { limit: 10, cursor: "abc123" })).toBe(
      "/api/departments/worship/l10/teams/team-1/meetings/history?limit=10&cursor=abc123"
    );
  });
});

describe("createL10V2Api", () => {
  it("sends exact PR #901 payload fields for rock milestones create, patch, and delete", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (init?.method === "DELETE") {
        return jsonResponse({ success: true, progress: { completedCount: 0, totalCount: 0, percentComplete: 0 } });
      }
      return jsonResponse({
        success: true,
        milestone: {
          id: "ms-1",
          rock_id: "rock-1",
          title: "Draft outline",
          due_on: "2026-12-30",
          done: false,
          done_at: null,
          sort_order: 0,
          created_by: "u-1",
          created_at: "2026-12-23T08:00:00Z",
          updated_at: "2026-12-23T08:00:00Z",
        },
        progress: { completedCount: 0, totalCount: 1, percentComplete: 0 },
      });
    }) as unknown as typeof fetch;

    const api = createL10V2Api("operations", fetcher);
    const created = await api.createRockMilestone("team-1", "rock-1", {
      title: "  Draft outline  ",
      due_on: "2026-12-30",
    });
    expect(created.ok).toBe(true);
    expect(calls[0]).toEqual({
      url: "/api/departments/operations/l10/teams/team-1/rocks/rock-1/milestones",
      method: "POST",
      body: { title: "Draft outline", due_on: "2026-12-30" },
    });

    const patched = await api.updateRockMilestone("team-1", "rock-1", "ms-1", { done: true });
    expect(patched.ok).toBe(true);
    expect(calls[1]).toEqual({
      url: "/api/departments/operations/l10/teams/team-1/rocks/rock-1/milestones/ms-1",
      method: "PATCH",
      body: { done: true },
    });

    const deleted = await api.deleteRockMilestone("team-1", "rock-1", "ms-1");
    expect(deleted.ok).toBe(true);
    expect(calls[2]).toEqual({
      url: "/api/departments/operations/l10/teams/team-1/rocks/rock-1/milestones/ms-1",
      method: "DELETE",
      body: null,
    });
  });

  it("sends exact PR #901 payload fields for cascading messages", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body));
      expect(parsed).toEqual({ target_department_id: null, message: "All-hands moved to Friday 9am" });
      return jsonResponse({
        success: true,
        cascading_messages: [
          {
            id: "cm-1",
            meeting_id: "meet-1",
            from_team_id: "team-1",
            target_department_id: null,
            message: "All-hands moved to Friday 9am",
            created_by: "u-1",
            acknowledged_at: null,
            acknowledged_by: null,
            created_at: "2026-12-23T09:00:00Z",
            updated_at: "2026-12-23T09:00:00Z",
            base_wide: true,
            target_department: null,
            from_team: { id: "team-1", slug: "ops", name: "Ops Team", department_id: "dept-1" },
            meeting: { id: "meet-1", started_at: "2026-12-23T08:00:00Z", ended_at: null },
          },
        ],
      });
    }) as unknown as typeof fetch;

    const api = createL10V2Api("operations", fetcher);
    const res = await api.createMeetingCascadingMessages("team-1", "meet-1", {
      target_department_id: null,
      message: "All-hands moved to Friday 9am",
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.cascading_messages[0].base_wide).toBe(true);
    }
  });

  it("maps 503 l10_v2_schema_pending and never leaks raw server error strings", async () => {
    const fetcher = vi.fn(async () =>
      jsonResponse({ error: "relation l10_rock_milestones does not exist", code: L10_V2_SCHEMA_PENDING }, 503)
    ) as unknown as typeof fetch;

    const api = createL10V2Api("operations", fetcher);
    const res = await api.getTeamRocksWithMilestones("team-1");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("error");
      expect(res.code).toBe(L10_V2_SCHEMA_PENDING);
      expect(isSchemaPending(res)).toBe(true);
      expect(JSON.stringify(res)).not.toContain("relation l10_rock_milestones");
    }
  });

  it("maps 401/403/404/409/400 and network errors to FailureKind", async () => {
    const cases: Array<[number, string]> = [
      [401, "unauthenticated"],
      [403, "forbidden"],
      [404, "not_found"],
      [409, "conflict"],
      [400, "invalid"],
    ];
    for (const [status, expected] of cases) {
      const fetcher = vi.fn(async () => jsonResponse({ error: "internal detail" }, status)) as unknown as typeof fetch;
      const res = await createL10V2Api("ops", fetcher).getMeetingHistory("team-1");
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.kind).toBe(expected);
    }

    const netFail = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const res = await createL10V2Api("ops", netFail).getScorecardHistory("team-1");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.kind).toBe("error");
  });
});
