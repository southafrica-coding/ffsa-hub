import type { Page, Route } from "@playwright/test";
import {
  CAMPUS_ID,
  CONNECT_TOKEN,
  DEPT,
  LEAVE_REQUEST_ID,
  LEAVE_TYPE_ID,
  L10_ISSUE_ID,
  L10_MEETING_ID,
  L10_TEAM_ID,
  NIGHT_ID,
  PERSON_ID,
  SET_ID,
  SONG_ID,
  USER_ID,
} from "./ids";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

const L10_SEGMENTS = ["segue", "scorecard", "rock_review", "headlines", "todo_list", "ids", "conclude"] as const;

export async function mockHubApis(page: Page) {
  let segmentIndex = 0;
  let meetingStarted = false;
  let issues: Array<{
    id: string;
    title: string;
    description: string | null;
    owner_id: string;
    status: string;
    priority: number | null;
    solved_at: string | null;
    source_meeting_id: string;
    resolved_meeting_id: string | null;
    created_at: string;
  }> = [
    {
      id: L10_ISSUE_ID,
      title: "Scorecard is off track",
      description: null,
      owner_id: USER_ID,
      status: "identified",
      priority: 1,
      solved_at: null,
      source_meeting_id: L10_MEETING_ID,
      resolved_meeting_id: null,
      created_at: "2026-12-23T07:00:00Z",
    },
  ];
  let todos: Array<Record<string, unknown>> = [];
  let leaveStatus: "pending" | "approved" | "declined" = "pending";
  let agreementAccepted = false;

  const team = {
    id: L10_TEAM_ID,
    department_id: DEPT.prayer.id,
    slug: "pw-l10",
    name: "P&W L10",
    meeting_weekday: 4,
    meeting_time: "09:00:00",
    meeting_timezone: "Africa/Johannesburg",
    facilitator_id: USER_ID,
    slack_channel_id: null,
    recap_source_team_id: null,
    sort_order: 1,
    is_active: true,
    my_role: "leader",
  };

  const meeting = () => ({
    id: L10_MEETING_ID,
    team_id: L10_TEAM_ID,
    department_id: DEPT.prayer.id,
    started_at: "2026-12-23T07:00:00Z",
    ended_at: null,
    facilitator_id: USER_ID,
    segment_timings: { [L10_SEGMENTS[segmentIndex]]: { started_at: "2026-12-23T07:00:00Z" } },
    current_segment: L10_SEGMENTS[segmentIndex],
  });

  const teamDetail = () => ({
    team,
    my_role: "leader",
    access: { canEdit: true, canManage: true },
    members: [{ profile_id: USER_ID, role: "leader", user: { id: USER_ID, first_name: "QA", last_name: "Staff" } }],
    rocks: [
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
        title: "Fill the Friday night wall",
        owner_user_id: USER_ID,
        status: "off_track",
        due_on: "2026-12-31",
        quarter: "2026 Q4",
      },
    ],
    measurables: [
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5",
        title: "Sets with a lead",
        owner_id: USER_ID,
        unit: "number",
        goal_value: 10,
        goal_direction: "at_least",
        sort_order: 1,
        is_active: true,
      },
    ],
    measurable_values: [],
    todos,
    issues,
    headlines: [],
    running_meeting: meetingStarted
      ? { meeting: meeting(), attendees: [{ profile_id: USER_ID, rating: null, name: "QA Staff" }], headlines: [] }
      : null,
  });

  await page.route("**/api/departments/**/l10**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path.endsWith("/l10") && method === "GET") {
      return json(route, { teams: [team] });
    }
    if (path.endsWith(`/teams/${L10_TEAM_ID}`) && method === "GET") {
      return json(route, teamDetail());
    }
    if (path.endsWith(`/teams/${L10_TEAM_ID}/headlines`) && method === "GET") {
      return json(route, { headlines: [] });
    }
    if (path.endsWith(`/teams/${L10_TEAM_ID}/meetings`) && method === "POST") {
      meetingStarted = true;
      segmentIndex = 0;
      return json(route, { meeting: meeting(), attendees: [{ profile_id: USER_ID, rating: null, name: "QA Staff" }] });
    }
    if (path.endsWith(`/meetings/${L10_MEETING_ID}`) && method === "GET") {
      return json(route, {
        meeting: meeting(),
        attendees: [{ profile_id: USER_ID, rating: 8, name: "QA Staff" }],
        headlines: [],
      });
    }
    if (path.endsWith("/advance") && method === "POST") {
      segmentIndex = Math.min(segmentIndex + 1, L10_SEGMENTS.length - 1);
      return json(route, { meeting: meeting() });
    }
    if (path.endsWith("/issues") && method === "POST") {
      const body = req.postDataJSON() as { title?: string };
      const issue = {
        id: `issue-${issues.length + 1}`,
        title: body.title || "New issue",
        description: null,
        owner_id: USER_ID,
        status: "identified",
        priority: null,
        solved_at: null,
        source_meeting_id: L10_MEETING_ID,
        resolved_meeting_id: null,
        created_at: new Date().toISOString(),
      };
      issues = [...issues, issue];
      return json(route, { issue });
    }
    if (path.includes("/issues/") && method === "PATCH") {
      const body = req.postDataJSON() as { status?: string };
      issues = issues.map((issue) => (path.endsWith(issue.id) ? { ...issue, ...body } : issue));
      return json(route, { issue: issues.find((issue) => path.endsWith(issue.id)) });
    }
    if (path.endsWith("/todos") && method === "POST") {
      const body = req.postDataJSON() as { title?: string };
      const todo = {
        id: `todo-${todos.length + 1}`,
        title: body.title || "Follow up",
        owner_id: USER_ID,
        due_on: "2026-12-30",
        done: false,
        done_at: null,
        source_meeting_id: L10_MEETING_ID,
        created_at: new Date().toISOString(),
      };
      todos = [...todos, todo];
      return json(route, { todo });
    }
    if (path.endsWith("/end") && method === "POST") {
      return json(route, {
        meeting: { ...meeting(), ended_at: "2026-12-23T08:30:00Z" },
        already_ended: false,
        recap: { outcome: "posted" },
        followup: { results: [{ user_id: USER_ID, outcome: "sent" }] },
      });
    }
    return json(route, teamDetail());
  });

  const leaveRequest = () => ({
    id: LEAVE_REQUEST_ID,
    department_id: DEPT.prayer.id,
    requester_id: USER_ID,
    leave_type_id: LEAVE_TYPE_ID,
    start_date: "2026-12-28",
    end_date: "2026-12-29",
    start_part: "full",
    end_part: "full",
    days_count: 2,
    days_by_year: { "2026": 2 },
    notes: "Family visit",
    covering_user_id: null,
    covering_note: null,
    status: leaveStatus,
    decided_by: leaveStatus === "pending" ? null : USER_ID,
    decided_at: leaveStatus === "pending" ? null : "2026-12-23T10:00:00Z",
    decision_note: leaveStatus === "declined" ? "Need you on the wall" : null,
    cancelled_by: null,
    cancelled_at: null,
    created_at: "2026-12-20T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
    type: { id: LEAVE_TYPE_ID, slug: "annual", label: "Annual leave" },
    requester: { id: USER_ID, name: "QA Staff" },
    covering: null,
    decided_by_person: null,
    sent_to: [],
    can_cancel: leaveStatus === "pending",
    can_decide: leaveStatus === "pending",
  });

  await page.route("**/api/departments/**/people-manager**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path.endsWith("/people-manager") && method === "GET") {
      return json(route, {
        department: { id: DEPT.prayer.id, slug: DEPT.prayer.slug, name: DEPT.prayer.name },
        me: {
          user_id: USER_ID,
          is_member: true,
          is_leader: true,
          is_admin: true,
          can_request: true,
          can_see_department: true,
        },
        year: 2026,
        today: "2026-12-23",
        types: [{ id: LEAVE_TYPE_ID, slug: "annual", label: "Annual leave", sort_order: 1, is_active: true, annual_allowance_days: 15 }],
        usage: [{ leave_type_id: LEAVE_TYPE_ID, slug: "annual", label: "Annual leave", guideline: 15, used: 2, pending: 1, remaining: 12, over: 0 }],
        goes_to: { via: "leader", people: [{ user_id: USER_ID, name: "QA Staff" }] },
        pending_to_decide: leaveStatus === "pending" ? 1 : 0,
      });
    }
    if (path.includes("/requests") && method === "GET" && !path.includes(LEAVE_REQUEST_ID)) {
      return json(route, { scope: url.searchParams.get("scope") || "pending", year: 2026, requests: [leaveRequest()] });
    }
    if (path.endsWith(`/requests/${LEAVE_REQUEST_ID}`) && method === "GET") {
      return json(route, { request: leaveRequest(), usage: [], also_away: [] });
    }
    if (path.endsWith("/requests") && method === "POST") {
      leaveStatus = "pending";
      return json(route, { success: true, request: leaveRequest() });
    }
    if (path.endsWith("/decision") && method === "POST") {
      const body = req.postDataJSON() as { decision?: "approved" | "declined" };
      leaveStatus = body.decision === "declined" ? "declined" : "approved";
      return json(route, { success: true, request: leaveRequest() });
    }
    if (path.endsWith("/preview") && method === "POST") {
      return json(route, {
        days: 2,
        by_year: { "2026": 2 },
        calendar_days: 2,
        weekend_days: [],
        holidays: [],
        no_working_days: false,
        usage: [],
        also_away: [],
        cover_conflicts: [],
        goes_to: { via: "leader", people: [] },
      });
    }
    if (path.includes("/usage")) {
      return json(route, {
        year: 2026,
        types: [{ id: LEAVE_TYPE_ID, slug: "annual", label: "Annual leave", sort_order: 1, is_active: true, annual_allowance_days: 15 }],
        people: [{ user_id: USER_ID, name: "QA Staff", role: "leader", usage: [] }],
      });
    }
    if (path.includes("/away")) {
      const from = url.searchParams.get("from") || "2026-12-21";
      const to = url.searchParams.get("to") || "2027-01-15";
      return json(route, { from, to, rows: [], days: [], holidays: [], warn_at: 3 });
    }
    if (path.includes("/blockouts")) return json(route, { blockouts: [] });
    return json(route, { ok: true });
  });

  await page.route("**/api/prayer-room/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith("/sets") && route.request().method() === "GET") {
      return json(route, [
        {
          id: SET_ID,
          title: "Morning prayer",
          set_date: "2026-12-23",
          start_time: "08:00:00",
          end_time: "09:30:00",
          status: "scheduled",
          slots: [{ status: "filled", seat_type_id: "lead", role: "lead" }],
        },
      ]);
    }
    if (path.endsWith("/wall-meta")) {
      return json(route, {
        seatTypes: [{ id: "lead", label: "Prayer lead", is_lead: true }],
        bands: [{ id: "band-m", band_name: "MORNING", day_of_week: 3, start_time: "08:00", end_time: "09:30", weekly_focus: null }],
      });
    }
    if (path.endsWith("/evaluators")) {
      return json(route, { queue: [], booked: [], evaluators: [], seatTypes: [], me: { staff: true, evaluator: true, scope: "all" } });
    }
    if (path.endsWith("/people")) return json(route, { roster: [] });
    if (path.includes("/applications")) return json(route, []);
    if (path.includes("/practice")) return json(route, { error: "practice unavailable in e2e mock" }, 404);
    if (path.includes("/blockouts") || path.includes("/room-closures")) return json(route, []);
    if (path.includes("/booking-suggestions")) return json(route, { suggestions: [] });
    return json(route, []);
  });

  await page.route("**/api/song-library**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/song-library" || path === "/api/song-library/") {
      return json(route, {
        songs: [
          {
            song: {
              id: SONG_ID,
              title: "Holy Forever",
              lyrics_md: "",
              last_activity_at: "2026-12-20T00:00:00Z",
              stage: "writing",
              placement: "library",
            },
            writers: [{ userId: USER_ID, name: "QA Staff" }],
            status: { stuck_days: 0, is_stuck: false, splits_agreed: true },
          },
        ],
        subscribedAllUploads: false,
      });
    }
    return json(route, { songs: [], subscribedAllUploads: false });
  });

  await page.route("**/api/hulc/connect**", async (route) => {
    if (route.request().method() === "GET") {
      return json(route, { campusName: "Potch Campus", nightName: "Jesus Night", nightDate: "2026-12-23T17:00:00+02:00" });
    }
    return json(route, { ok: true }, 201);
  });

  await page.route("**/api/departments/hulk/hulc/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path.endsWith("/agreement") && method === "GET") {
      return json(route, { accepted: agreementAccepted, version: "2026-12-draft-1", required: true });
    }
    if (path.endsWith("/agreement") && method === "POST") {
      agreementAccepted = true;
      return json(route, { accepted: true }, 201);
    }
    if (path.endsWith("/campuses")) {
      return json(route, {
        campuses: [
          {
            id: CAMPUS_ID,
            name: "Potch Campus",
            regionId: "region-1",
            city: "Potchefstroom",
            roles: ["captain"],
            can: { inbox: true, createNight: true, assign: true, manageTeam: true },
          },
        ],
      });
    }
    if (path.endsWith("/night-types")) {
      return json(route, { nightTypes: [{ id: "nt1", slug: "jesus-night", name: "Jesus Night", countsResponses: true }] });
    }
    if (path.endsWith("/my-people")) {
      return json(route, {
        people: [
          {
            id: PERSON_ID,
            campusId: CAMPUS_ID,
            displayName: "Lebo M.",
            stage: "assigned",
            sideState: null,
            source: "connect_card",
            summary: "Just visiting · Jesus Night",
            isMinor: false,
            createdAt: "2026-12-22T18:00:00Z",
            ownerAssignedAt: "2026-12-22T19:00:00Z",
            nextStep: "WhatsApp hello",
            nextStepAt: "2026-12-24T10:00:00Z",
          },
        ],
      });
    }
    if (path.endsWith("/nights") && method === "GET") {
      return json(route, {
        nights: [
          {
            id: NIGHT_ID,
            campusId: CAMPUS_ID,
            campusName: "Potch Campus",
            nightTypeName: "Jesus Night",
            title: "Jesus Night",
            location: "Hall",
            startsAt: "2026-12-23T17:00:00+02:00",
            status: "open",
          },
        ],
      });
    }
    if (path.endsWith(`/nights/${NIGHT_ID}`) && method === "GET") {
      return json(route, {
        night: {
          id: NIGHT_ID,
          campusId: CAMPUS_ID,
          campusName: "Potch Campus",
          nightTypeName: "Jesus Night",
          title: "Jesus Night",
          location: "Hall",
          startsAt: "2026-12-23T17:00:00+02:00",
          status: "open",
          counts: { in_room: 12, gave_life: 1, recommitted: 0, healed: 0, need_prayer: 2 },
          added: { total: 3, connectCard: 2, hostAdded: 1, afterTheNight: 0 },
          gaps: [],
          canClose: true,
        },
      });
    }
    if (path.endsWith("/connect-link")) {
      return json(route, {
        link: {
          nightId: NIGHT_ID,
          campusId: CAMPUS_ID,
          token: CONNECT_TOKEN,
          path: `/connect/hulc/${CONNECT_TOKEN}`,
          url: `http://127.0.0.1:3000/connect/hulc/${CONNECT_TOKEN}`,
          createdAt: "2026-12-23T16:00:00Z",
        },
      });
    }
    if (path.endsWith("/guests")) return json(route, { guests: [] });
    if (path.endsWith("/counts") && method === "POST") {
      return json(route, { counts: { in_room: 13, gave_life: 1, recommitted: 0, healed: 0, need_prayer: 2 } });
    }
    if (path.endsWith("/inbox")) {
      return json(route, {
        campusId: CAMPUS_ID,
        campusName: "Potch Campus",
        people: [],
        owners: [],
        viewer: { userId: USER_ID, canAssignOthers: true },
        reconnectRequests: [],
      });
    }
    if (path.includes(`/people/${PERSON_ID}`)) {
      return json(route, {
        person: {
          id: PERSON_ID,
          stage: "assigned",
          sideState: null,
          ownerUserId: USER_ID,
          nextStep: "WhatsApp hello",
          nextStepAt: "2026-12-24T10:00:00Z",
          access: "full",
          campusId: CAMPUS_ID,
          firstName: "Lebo",
          lastName: "Mokoena",
          isMinor: false,
          schoolName: null,
          residence: null,
          yearOfStudy: null,
          source: "connect_card",
          createdAt: "2026-12-22T18:00:00Z",
          responses: ["just_visiting"],
          optedOut: false,
          contact: { whatsapp: "+27825550100", email: null, guardianName: null, guardianWhatsapp: null, guardianRelationship: null },
          whatsappLink: "https://wa.me/27825550100?text=Hi%20Lebo",
          prayerNeeds: [],
          timeline: [],
          campusName: "Potch Campus",
          ownerName: "QA Staff",
        },
      });
    }
    return json(route, { ok: true });
  });

  await page.route("**/api/campaigns/**", async (route) => {
    if (route.request().method() === "PATCH") return json(route, { ok: true });
    return json(route, { ok: true });
  });
}
