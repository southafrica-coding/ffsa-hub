import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "tharina" } as { id: string } | null,
  canManage: true,
  canView: false,
  adminCalls: 0,
  users: [] as Array<Record<string, unknown>>,
  enrollmentUsers: null as Record<string, unknown> | null,
  nationality: null as string | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    state.adminCalls += 1;
    return {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        let id: string | null = null;
        q.select = () => q;
        q.in = async (_c: string, ids: string[]) => ({
          data: table === "users" ? state.users.filter((u) => ids.includes(u.id as string)) : [],
        });
        q.eq = (_c: string, v: string) => {
          id = v;
          return q;
        };
        q.maybeSingle = async () => ({ data: state.users.find((u) => u.id === id) ?? null });
        return q;
      },
    };
  },
}));
vi.mock("@/lib/finance-access", () => ({
  getFinanceHubAccess: async () => ({ fullFinance: state.canView || state.canManage, financeOffice: false }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => sessionClient(),
}));
vi.mock("@/lib/api-auth", () => ({
  canManageFinance: async () => state.canManage,
}));
vi.mock("@/services/school-billing", () => ({
  getCountryTierMap: async () => ({ "south africa": "B", "united states": "C" }),
  billingBlockedReason: async () => null,
}));
vi.mock("@/services/billing-plan-builder", () => ({
  commitWholeProgramPlan: async () => ({ ok: true }),
  commitSegmentPlans: async () => ({ ok: true }),
}));

function sessionClient() {
  return {
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.single = async () =>
        table === "enrollments"
          ? {
              data: {
                id: "enr-1",
                user_id: "stu-1",
                program_id: "prog-1",
                enrolled_at: "2026-01-10T00:00:00Z",
                users: state.enrollmentUsers,
              },
              error: null,
            }
          : { data: null, error: null };
      return q;
    },
  };
}

import {
  hydrateStudentIdentities,
  nationalityForEnrollment,
  studentDisplayName,
  viewerHasFullFinance,
} from "@/lib/school-billing-hydration";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "@/app/api/finance/school-fees/student-program-billing/route";

beforeEach(() => {
  state.user = { id: "tharina" };
  state.canManage = true;
  state.canView = false;
  state.adminCalls = 0;
  state.users = [
    { id: "stu-1", first_name: "Lerato", last_name: "Mokoena", preferred_name: null, nationality: "South Africa" },
  ];
  state.enrollmentUsers = null;
});

describe("student identity hydration for non-admin finance viewers", () => {
  it("fills names and nationality via the service role when the session embed is null", async () => {
    const rows = await hydrateStudentIdentities(createAdminClient(), [
      { id: "enr-1", user_id: "stu-1", users: null },
      { id: "enr-2", user_id: "stu-2", users: null },
    ]);
    expect(rows[0].users).toMatchObject({ first_name: "Lerato", last_name: "Mokoena", nationality: "South Africa" });
    expect(studentDisplayName(rows[0].users)).toBe("Lerato Mokoena");
    // stu-2 was deleted: stays null and displays as Unknown.
    expect(rows[1].users).toBeNull();
    expect(studentDisplayName(rows[1].users)).toBe("Unknown");
  });

  it("keeps an embed the session client could already read", async () => {
    const existing = { id: "stu-1", first_name: "Admin", last_name: "Seen", preferred_name: null, nationality: "USA" };
    const rows = await hydrateStudentIdentities(createAdminClient(), [{ id: "e", user_id: "stu-1", users: existing }]);
    expect(rows[0].users).toBe(existing);
  });

  it("a deleted enrolment (user_id null) stays null", async () => {
    const rows = await hydrateStudentIdentities(createAdminClient(), [{ id: "e", user_id: null, users: null }]);
    expect(rows[0].users).toBeNull();
  });

  it("viewerHasFullFinance is true for finance_admin and false otherwise", async () => {
    expect(await viewerHasFullFinance(sessionClient())).toBe(true);
    state.canManage = false;
    expect(await viewerHasFullFinance(sessionClient())).toBe(false);
    state.user = null;
    state.canManage = true;
    expect(await viewerHasFullFinance(sessionClient())).toBe(false);
  });
});

describe("POST /api/finance/school-fees/student-program-billing", () => {
  const req = (body: Record<string, unknown> = {}) =>
    new Request("https://hub.test/api/finance/school-fees/student-program-billing", {
      method: "POST",
      body: JSON.stringify({ enrollment_id: "enr-1", whole_program: true, action: "preview", ...body }),
    });

  it("non-admin finance_admin gets the real tier and region from hydrated nationality", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tier).toBe("B");
    expect(json.region).toBe("za");
    expect(state.adminCalls).toBe(1);
  });

  it("uses the embed when the session client could read it, without the service role", async () => {
    state.enrollmentUsers = { id: "stu-1", nationality: "United States" };
    const json = await (await POST(req())).json();
    expect(json.tier).toBe("C");
    expect(json.region).toBe("us");
    expect(state.adminCalls).toBe(0);
  });

  it("a deleted student falls back to Tier A without throwing", async () => {
    state.users = [];
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect((await res.json()).tier).toBe("A");
  });

  it("unauthorized user is 403 and never calls createAdminClient", async () => {
    state.canManage = false;
    const res = await POST(req());
    expect(res.status).toBe(403);
    expect(state.adminCalls).toBe(0);
  });

  it("unauthenticated user is 401 and never calls createAdminClient", async () => {
    state.user = null;
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect(state.adminCalls).toBe(0);
  });
});

describe("nationalityForEnrollment", () => {
  it("returns null for a deleted user", async () => {
    expect(await nationalityForEnrollment(() => createAdminClient(), { user_id: "gone", users: null })).toBeNull();
  });
});
