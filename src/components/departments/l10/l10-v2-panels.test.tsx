import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createL10Api } from "./api";
import { createL10V2Api } from "./v2-api";
import { RocksPanel } from "./rocks-panel";
import { ScorecardPanel } from "./scorecard-panel";
import { IssuesPanel } from "./issues-panel";
import { TodosPanel } from "./todos-panel";
import { MeetingsPanel } from "./meetings-panel";
import type { L10Issue, L10Rock, L10Team, L10Todo } from "./types";
import type {
  CascadingMessageView,
  MeetingHistoryResponse,
  RockWithMilestones,
  ScorecardHistoryResponse,
} from "./v2-types";

const people = [
  { id: "u-1", name: "Thabo Mokoena" },
  { id: "u-2", name: "Lerato Dlamini" },
];

const team: L10Team = {
  id: "team-1",
  department_id: "dept-1",
  slug: "operations",
  name: "Operations",
  meeting_weekday: 3,
  meeting_time: "09:00:00",
  meeting_timezone: "Africa/Johannesburg",
  facilitator_id: "u-1",
  slack_channel_id: null,
  recap_source_team_id: null,
  sort_order: 0,
  is_active: true,
};

const api = createL10Api("operations");
const v2Api = createL10V2Api("operations");

describe("L10 v2 pillar panels", () => {
  it("renders RocksPanel with plain-English copy, milestone progress, and respects canEdit", () => {
    const rocksWithMilestones: RockWithMilestones[] = [
      {
        rock: {
          id: "rock-1",
          team_id: "team-1",
          quarter: "2026-Q4",
          title: "Launch volunteer onboarding handbook",
          owner_user_id: "u-1",
          status: "on_track",
          due_on: "2026-12-31",
        },
        milestones: [
          {
            id: "ms-1",
            rock_id: "rock-1",
            title: "Interview department leads",
            due_on: "2026-11-15",
            done: true,
            done_at: "2026-11-14T10:00:00Z",
            sort_order: 0,
            created_by: "u-1",
            created_at: "2026-11-01T08:00:00Z",
            updated_at: "2026-11-14T10:00:00Z",
          },
          {
            id: "ms-2",
            rock_id: "rock-1",
            title: "Publish PDF to Hub",
            due_on: "2026-12-20",
            done: false,
            done_at: null,
            sort_order: 1,
            created_by: "u-1",
            created_at: "2026-11-01T08:00:00Z",
            updated_at: "2026-11-01T08:00:00Z",
          },
        ],
        progress: { completedCount: 1, totalCount: 2, percentComplete: 50 },
      },
    ];

    const editableHtml = renderToStaticMarkup(
      <RocksPanel
        teamId="team-1"
        v2Api={v2Api}
        fallbackRocks={[]}
        rocksWithMilestones={rocksWithMilestones}
        loading={false}
        schemaPending={false}
        error={null}
        people={people}
        canEdit={true}
        quarter="2026-Q4"
        onRefresh={vi.fn(async () => undefined)}
      />
    );
    expect(editableHtml).toContain("Quarterly goals (Rocks)");
    expect(editableHtml).toContain("90-day priorities");
    expect(editableHtml).toContain("Launch volunteer onboarding handbook");
    expect(editableHtml).toContain("1/2 done");
    expect(editableHtml).toContain("50%");
    expect(editableHtml).toContain("Add milestone");

    const readOnlyHtml = renderToStaticMarkup(
      <RocksPanel
        teamId="team-1"
        v2Api={v2Api}
        fallbackRocks={[]}
        rocksWithMilestones={rocksWithMilestones}
        loading={false}
        schemaPending={false}
        error={null}
        people={people}
        canEdit={false}
        quarter="2026-Q4"
        onRefresh={vi.fn(async () => undefined)}
      />
    );
    expect(readOnlyHtml).not.toContain("Add milestone");
    expect(readOnlyHtml).not.toContain("Remove");

    const fallbackRocks: L10Rock[] = [
      { id: "r-2", title: "Fallback rock", owner_user_id: "u-2", status: "off_track", due_on: null, quarter: "2026-Q4" },
    ];
    const pendingHtml = renderToStaticMarkup(
      <RocksPanel
        teamId="team-1"
        v2Api={v2Api}
        fallbackRocks={fallbackRocks}
        rocksWithMilestones={null}
        loading={false}
        schemaPending={true}
        error={null}
        people={people}
        canEdit={true}
        quarter="2026-Q4"
        onRefresh={vi.fn(async () => undefined)}
      />
    );
    expect(pendingHtml).toContain("Fallback rock");
    expect(pendingHtml).toContain("turned on yet");
  });

  it("renders ScorecardPanel with 13-week history, hit rate, sparkline, and respects canEdit", () => {
    const history: ScorecardHistoryResponse = {
      team: { id: "team-1", slug: "operations", name: "Operations" },
      access: { canView: true, canEdit: true, canManage: true },
      weeks_count: 4,
      weeks: ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"],
      current_week: "2026-12-21",
      measurables: [
        {
          id: "m-1",
          title: "Sunday volunteers checked in",
          unit: "number",
          goal_value: 20,
          goal_direction: "at_least",
          is_active: true,
          owner: { id: "u-1", name: "Thabo Mokoena", user: null },
          entries: [
            { week_start: "2026-11-30", value: 18, goal: 20, status: "off_track", note: null, entered_by: "u-1" },
            { week_start: "2026-12-07", value: 21, goal: 20, status: "on_track", note: null, entered_by: "u-1" },
            { week_start: "2026-12-14", value: 22, goal: 20, status: "on_track", note: null, entered_by: "u-1" },
            { week_start: "2026-12-21", value: 24, goal: 20, status: "on_track", note: null, entered_by: "u-1" },
          ],
          sparkline: [18, 21, 22, 24],
          current: { week_start: "2026-12-21", value: 24, goal: 20, status: "on_track", note: null, entered_by: "u-1" },
          stats: {
            entered_count: 4,
            on_track_count: 3,
            off_track_count: 1,
            hit_rate_percent: 75,
            average: 21.25,
            trend: "up",
            change: 2,
          },
        },
      ],
    };

    const html = renderToStaticMarkup(
      <ScorecardPanel
        teamId="team-1"
        api={api}
        v2Api={v2Api}
        measurableValues={[]}
        history={history}
        weeksWindow={13}
        onChangeWindow={vi.fn()}
        loading={false}
        error={null}
        canEdit={true}
        onValueRecorded={vi.fn(async () => undefined)}
      />
    );
    expect(html).toContain("Weekly numbers (Scorecard)");
    expect(html).toContain("Sunday volunteers checked in");
    expect(html).toContain("75%");
    expect(html).toContain("3/4 on track");
    expect(html).toContain("Update this week");
    expect(html).toContain("<polyline");

    const roHtml = renderToStaticMarkup(
      <ScorecardPanel
        teamId="team-1"
        api={api}
        v2Api={v2Api}
        measurableValues={[]}
        history={history}
        weeksWindow={13}
        onChangeWindow={vi.fn()}
        loading={false}
        error={null}
        canEdit={false}
        onValueRecorded={vi.fn(async () => undefined)}
      />
    );
    expect(roHtml).not.toContain("Update this week");
  });

  it("renders IssuesPanel with plain-English IDS explainer and priority controls", () => {
    const issues: L10Issue[] = [
      {
        id: "iss-1",
        title: "Sound booth cable tray needs labelling",
        description: null,
        owner_id: "u-1",
        status: "identified",
        priority: 1,
        solved_at: null,
        source_meeting_id: null,
        resolved_meeting_id: null,
        created_at: "2026-12-20T09:00:00Z",
      },
    ];
    const html = renderToStaticMarkup(
      <IssuesPanel
        teamId="team-1"
        api={api}
        issues={issues}
        people={people}
        today="2026-12-23"
        canEdit={true}
        onChanged={vi.fn(async () => undefined)}
      />
    );
    expect(html).toContain("Issues to solve (IDS)");
    expect(html).toContain("Identify, Discuss, and Solve");
    expect(html).toContain("Sound booth cable tray needs labelling");
    expect(html).toContain("#1");
    expect(html).toContain("Solved → to-do");
  });

  it("renders TodosPanel with completion rate, overdue flag, and respects canEdit", () => {
    const todos: L10Todo[] = [
      {
        id: "t-1",
        title: "Confirm generator service date",
        owner_id: "u-2",
        due_on: "2026-12-20",
        done: false,
        done_at: null,
        source_meeting_id: null,
        created_at: "2026-12-16T08:00:00Z",
      },
      {
        id: "t-2",
        title: "Order extra gaffer tape",
        owner_id: "u-1",
        due_on: "2026-12-22",
        done: true,
        done_at: "2026-12-21T10:00:00Z",
        source_meeting_id: null,
        created_at: "2026-12-16T08:00:00Z",
      },
    ];
    const html = renderToStaticMarkup(
      <TodosPanel
        teamId="team-1"
        api={api}
        todos={todos}
        people={people}
        today="2026-12-23"
        canEdit={true}
        onToggleTodo={vi.fn(async () => undefined)}
        pendingTodoId={null}
        onChanged={vi.fn(async () => undefined)}
      />
    );
    expect(html).toContain("7-day To-Dos");
    expect(html).toContain("1 open · 50% done");
    expect(html).toContain("Overdue");
    expect(html).toContain("Completed (1)");
  });

  it("renders MeetingsPanel with history summary, past meetings, and cascading messages", () => {
    const history: MeetingHistoryResponse = {
      team: { id: "team-1", slug: "operations", name: "Operations" },
      access: { canView: true, canEdit: true, canManage: true },
      meetings: [
        {
          id: "meet-1",
          team_id: "team-1",
          started_at: "2026-12-16T07:00:00Z",
          ended_at: "2026-12-16T08:25:00Z",
          duration_minutes: 85,
          facilitator_id: "u-1",
          notes: null,
          attendee_count: 5,
          rating_count: 5,
          average_rating: 8.6,
          todos: { total: 6, completed: 5, completion_percent: 83 },
          issues_solved_count: 3,
          issues_raised_count: 4,
          cascading_message_count: 1,
        },
      ],
      summary: {
        meetings_counted: 6,
        average_rating: 8.4,
        rating_count: 28,
        todo_completion_percent: 88,
        todos_total: 34,
        todos_completed: 30,
        issues_solved: 19,
        cascading_messages: 4,
      },
      pagination: { limit: 10, next_cursor: "next-tok", has_more: true, offset: null, total: 12 },
      cascading_available: true,
    };
    const incoming: CascadingMessageView[] = [
      {
        id: "cm-1",
        meeting_id: "meet-other",
        from_team_id: "team-lead",
        target_department_id: null,
        message: "Campus gates close at 18:00 on Christmas Eve.",
        created_by: "u-9",
        acknowledged_at: null,
        acknowledged_by: null,
        created_at: "2026-12-22T09:00:00Z",
        updated_at: "2026-12-22T09:00:00Z",
        base_wide: true,
        target_department: null,
        from_team: { id: "team-lead", slug: "leadership", name: "Base Leadership", department_id: "dept-lead" },
        meeting: null,
      },
    ];

    const html = renderToStaticMarkup(
      <MeetingsPanel
        team={team}
        siblingTeams={[]}
        api={api}
        live={null}
        startLabel="Start weekly meeting"
        starting={false}
        onStartOrResume={vi.fn()}
        history={history}
        historyLoading={false}
        historyError={null}
        loadingMore={false}
        onLoadMore={vi.fn()}
        incomingMessages={incoming}
        cascadingSchemaPending={false}
        headlines={[]}
        recaps={[]}
        people={people}
        canEdit={true}
        pendingHeadlineId={null}
        onDismissHeadline={vi.fn()}
        onRestoreHeadline={vi.fn()}
        onHeadlineAdded={vi.fn(async () => undefined)}
      />
    );
    expect(html).toContain("Weekly L10 meetings");
    expect(html).toContain("8.4");
    expect(html).toContain("88%");
    expect(html).toContain("85 min");
    expect(html).toContain("Load older meetings");
    expect(html).toContain("Base-wide");
    expect(html).toContain("Campus gates close at 18:00 on Christmas Eve.");
  });
});
