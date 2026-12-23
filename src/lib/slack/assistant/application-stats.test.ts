import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  apps: [] as Array<Record<string, unknown>>,
  enrols: [] as Array<Record<string, unknown>>,
  emails: {} as Record<string, string>,
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/services/labels", () => ({ getLabels: async () => [], getLabelContacts: async () => [] }));
vi.mock("@/services/events", () => ({ getEvents: async () => ({ data: [], error: null }) }));
vi.mock("@/services/schools", () => ({ getPrograms: async () => ({ data: [], error: null }) }));
vi.mock("@/services/schools-analytics", () => ({
  getScopedPrograms: async () => ({ data: [{ id: "p1" }, { id: "p2" }], error: null }),
  getApplicationStatusRows: async () => ({ data: state.apps, error: null }),
  getEnrollmentStatusRows: async () => ({ data: state.enrols, error: null }),
  withEnrollmentUserEmails: async (_a: unknown, rows: Array<{ user_id: string | null }>) => ({
    data: rows.map((r) => ({ ...r, user_email: r.user_id ? (state.emails[r.user_id] ?? null) : null })),
    error: null,
  }),
}));

import { applicationStats } from "./tools";

const app = (status: string, user_id: string | null, applicant_email: string | null, submitted_at: string | null = null) => ({
  program_id: "p1",
  status,
  user_id,
  applicant_email,
  submitted_at,
});

beforeEach(() => {
  state.apps = [];
  state.enrols = [];
  state.emails = {};
});

describe("application_stats counts people by stage, like the dashboard", () => {
  it("returns every stage, each person once, adding up to the total", async () => {
    state.apps = [
      app("accepted", null, "sam@x.com"), // enrolled below: counted once, as enrolled
      app("accepted", "u2", "kim@x.com"),
      app("submitted", "u3", null),
      app("rejected", "u4", null),
      app("cancelled", "u5", null),
    ];
    state.enrols = [{ program_id: "p1", status: "arrived", user_id: "u1" }];
    state.emails = { u1: "Sam@x.com" };
    const out = (await applicationStats({})) as { total: number; stages: Record<string, number> };
    expect(out.stages).toMatchObject({ applied: 1, accepted: 1, enrolled: 1, declined: 1, withdrawn: 1, total: 5 });
    expect(out.total).toBe(5);
    const parts = ["applied", "waitlisted", "accepted", "enrolled", "declined", "withdrawn", "left", "other"];
    expect(parts.reduce((n, k) => n + out.stages[k], 0)).toBe(out.total);
  });

  it("answers one stage, and maps an old status name to its stage", async () => {
    state.apps = [app("accepted", "u2", null), app("accepted", "u3", null), app("submitted", "u4", null)];
    state.enrols = [{ program_id: "p1", status: "arrived", user_id: "u3" }];
    expect(await applicationStats({ status: "accepted" })).toMatchObject({ stage: "accepted", count: 1, total: 3 });
    expect(await applicationStats({ status: "enrolled" })).toMatchObject({ stage: "enrolled", count: 1 });
    expect(await applicationStats({ status: "submitted" })).toMatchObject({ stage: "applied", count: 1 });
  });

  it("rejects a status it does not know instead of answering zero", async () => {
    expect(await applicationStats({ status: "mystery" })).toHaveProperty("error");
  });

  it("a period keeps only people who applied in it, at their current stage", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 40 * 86_400_000).toISOString();
    const recent = new Date(now.getTime() - 60_000).toISOString();
    state.apps = [app("accepted", "u1", null, old), app("submitted", "u2", null, recent)];
    const out = (await applicationStats({ period: "this_month" })) as { total: number; stages: Record<string, number> };
    expect(out.total).toBe(1);
    expect(out.stages.applied).toBe(1);
  });
});
