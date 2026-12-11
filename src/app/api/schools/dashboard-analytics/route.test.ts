import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  level: "manage" as "manage" | "view" | null,
  apps: [] as Array<{ program_id: string; status: string; user_id: string | null; applicant_email: string | null }>,
  enrols: [] as Array<{ program_id: string; status: string; user_id: string | null; person_email?: string | null }>,
  /** users.email by user id, as the service-role lookup would return it. */
  emails: {} as Record<string, string>,
  /** Set to make the service-role email lookup fail. */
  lookupError: null as string | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/auth/schools-count-scopes", () => ({
  getSchoolsCountScopes: async () => ({
    globalLevel: state.level,
    programLevels: {},
  }),
}));
vi.mock("@/services/schools-analytics", () => ({
  getScopedPrograms: async () => ({
    data: [
      { id: "p1", name: "School One", code: "S1" },
      { id: "p2", name: "School Two", code: "S2" },
    ],
    error: null,
  }),
  getApplicationStatusRows: async () => ({ data: state.apps, error: null }),
  getEnrollmentStatusRows: async () => ({ data: state.enrols, error: null }),
  withEnrollmentUserEmails: async (_getAdmin: unknown, rows: Array<{ user_id: string | null }>) =>
    state.lookupError
      ? { data: rows, error: { message: state.lookupError } }
      : {
          data: rows.map((r) => ({ ...r, user_email: r.user_id ? (state.emails[r.user_id] ?? null) : null })),
          error: null,
        },
}));

import { GET } from "./route";

const app = (program_id: string, status: string, user_id: string | null) => ({
  program_id,
  status,
  user_id,
  applicant_email: null,
});

beforeEach(() => {
  state.level = "manage";
  state.apps = [];
  state.enrols = [];
  state.emails = {};
  state.lookupError = null;
});

describe("GET /api/schools/dashboard-analytics", () => {
  it("counts each person once, so accepted people are not in applied and enrolled is not bigger than the people who got in", async () => {
    state.apps = [
      app("p1", "submitted", "a"),
      app("p1", "accepted", "b"),
      app("p1", "accepted", "c"),
      app("p1", "cancelled", "d"), // arrived, then the application was cancelled
      app("p1", "rejected", "e"),
    ];
    state.enrols = [
      { program_id: "p1", status: "waiting_for_arrival", user_id: "b" },
      { program_id: "p1", status: "arrived", user_id: "c" },
      { program_id: "p1", status: "arrived", user_id: "d" },
      { program_id: "p1", status: "arrived", user_id: "added-by-hand" },
    ];
    const body = await (await GET()).json();
    const p1 = body.programs.find((p: { id: string }) => p.id === "p1");
    expect(p1.stages).toMatchObject({
      applied: 1,
      accepted: 1, // b: accepted, not arrived yet
      enrolled: 3, // c, d and the hand-added student
      declined: 1,
      withdrawn: 0,
      total: 6,
    });
    expect(p1.byStatus).toMatchObject({ accepted: 2, submitted: 1 });
    const parts = ["applied", "waitlisted", "accepted", "enrolled", "declined", "withdrawn", "left", "other"] as const;
    expect(parts.reduce((n, k) => n + p1.stages[k], 0)).toBe(p1.stages.total);
  });

  it("totals are the sum of the schools and add up across the buckets", async () => {
    state.apps = [app("p1", "submitted", "a"), app("p2", "accepted", "a"), app("p2", "waitlisted", "z")];
    state.enrols = [{ program_id: "p2", status: "arrived", user_id: "a" }];
    const body = await (await GET()).json();
    expect(body.totals.stages).toMatchObject({ applied: 1, waitlisted: 1, enrolled: 1, accepted: 0, total: 3 });
    expect(body.totals.enrollmentRate).toBe(100);
    expect(body.canSeeAll).toBe(true);
  });

  it("omits the per-status breakdown for view-level grants", async () => {
    state.level = "view";
    state.apps = [app("p1", "submitted", "a")];
    const body = await (await GET()).json();
    expect(body.programs[0].byStatus).toBeNull();
    expect(body.programs[0].stages.applied).toBe(1);
  });

  it("a public application with no user id and the enrolment of the same email are one person (Review round 1)", async () => {
    state.apps = [
      { program_id: "p1", status: "accepted", user_id: null, applicant_email: "Sam@X.com" },
      { program_id: "p1", status: "accepted", user_id: null, applicant_email: "lee@x.com" },
    ];
    state.enrols = [{ program_id: "p1", status: "arrived", user_id: "u-sam" }];
    state.emails = { "u-sam": "sam@x.com" };
    const body = await (await GET()).json();
    const p1 = body.programs.find((p: { id: string }) => p.id === "p1");
    expect(p1.stages).toMatchObject({ accepted: 1, enrolled: 1, total: 2 }); // Sam once (enrolled), Lee accepted
    expect(body.totals.stages.total).toBe(2);
  });

  it("an orphaned enrolment is matched to its application by person_email", async () => {
    state.apps = [{ program_id: "p1", status: "accepted", user_id: null, applicant_email: "gone@x.com" }];
    state.enrols = [{ program_id: "p1", status: "arrived", user_id: null, person_email: "Gone@x.com" }];
    const body = await (await GET()).json();
    const p1 = body.programs.find((p: { id: string }) => p.id === "p1");
    expect(p1.stages).toMatchObject({ accepted: 0, enrolled: 1, total: 1 });
  });

  it("fails closed when the email lookup fails: 500, no counts that could count a person twice", async () => {
    state.apps = [{ program_id: "p1", status: "accepted", user_id: null, applicant_email: "a@x.com" }];
    state.enrols = [{ program_id: "p1", status: "arrived", user_id: "u1" }];
    state.lookupError = "lookup down";
    const res = await GET();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("lookup down");
    expect(body.programs).toBeUndefined();
  });
});
