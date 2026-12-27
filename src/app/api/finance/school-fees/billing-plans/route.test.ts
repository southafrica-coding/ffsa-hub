import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "tharina" } as { id: string } | null,
  canManage: true,
  adminCalls: 0,
  users: [] as Array<Record<string, unknown>>,
  enrollmentUsers: null as Record<string, unknown> | null,
  enrollmentUserId: "stu-1" as string | null,
  upserts: [] as Array<Record<string, unknown>>,
  itemTiers: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    state.adminCalls += 1;
    return {
      from: () => {
        let id: string | null = null;
        const q: Record<string, unknown> = {};
        q.select = () => q;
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
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (c: string, v: string) => {
        if (table === "fee_charge_items" && c === "tier") state.itemTiers.push(v);
        return q;
      };
      q.single = async () => {
        if (table === "enrollments") {
          return {
            data: {
              id: "enr-1",
              user_id: state.enrollmentUserId,
              program_id: "prog-1",
              enrolled_at: "2026-01-10T00:00:00Z",
              users: state.enrollmentUsers,
            },
            error: null,
          };
        }
        if (table === "billing_courses") {
          return { data: { id: "course-1", program_id: "prog-1", arrival_date: null, start_date: "2026-02-01" }, error: null };
        }
        return { data: null, error: null };
      };
      q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
      return q;
    },
  }),
}));
vi.mock("@/lib/api-auth", () => ({ canManageFinance: async () => state.canManage }));
vi.mock("@/services/school-billing", () => ({
  getCountryTierMap: async () => ({ "south africa": "B", "united states": "A", kenya: "C" }),
  billingBlockedReason: async () => null,
  upsertBillingPlan: async (_db: unknown, data: Record<string, unknown>) => {
    state.upserts.push(data);
    return { data: { id: "plan-1" }, error: null };
  },
  replaceScheduledRows: async () => ({ error: null }),
}));
vi.mock("@/lib/finance/schedule-builder", () => ({
  buildSchedule: () => ({ rows: [], warnings: [] }),
  scheduleTotal: () => 0,
}));

import { POST } from "@/app/api/finance/school-fees/billing-plans/route";

const req = (body: Record<string, unknown> = {}) =>
  new Request("https://hub.test/api/finance/school-fees/billing-plans", {
    method: "POST",
    body: JSON.stringify({ enrollment_id: "enr-1", course_id: "course-1", action: "preview", ...body }),
  });

beforeEach(() => {
  state.user = { id: "tharina" };
  state.canManage = true;
  state.adminCalls = 0;
  state.users = [
    { id: "stu-1", nationality: "South Africa" },
    { id: "stu-us", nationality: "United States" },
  ];
  state.enrollmentUsers = null;
  state.enrollmentUserId = "stu-1";
  state.upserts = [];
  state.itemTiers = [];
});

describe("POST /api/finance/school-fees/billing-plans auto tier for non-admin finance_admin", () => {
  it("auto preview uses the hydrated South African nationality (Tier B, za)", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tier).toBe("B");
    expect(json.region).toBe("za");
    expect(state.itemTiers).toEqual(["B"]);
    expect(state.adminCalls).toBe(1);
  });

  it("auto commit writes the hydrated tier and region", async () => {
    state.enrollmentUserId = "stu-us";
    const res = await POST(req({ action: "commit" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.tier).toBe("A");
    expect(json.region).toBe("us");
    expect(state.upserts[0]).toMatchObject({ tier: "A", xero_region: "us", tier_override: false });
  });

  it("auto commit for a Kenyan student writes Tier C", async () => {
    state.users = [{ id: "stu-1", nationality: "Kenya" }];
    await POST(req({ action: "commit" }));
    expect(state.upserts[0]).toMatchObject({ tier: "C", xero_region: "za" });
  });

  it("uses the embed when the session client could read it, without the service role", async () => {
    state.enrollmentUsers = { id: "stu-1", nationality: "Kenya" };
    const json = await (await POST(req())).json();
    expect(json.tier).toBe("C");
    expect(state.adminCalls).toBe(0);
  });

  it("a deleted student falls back to Tier A / za without throwing", async () => {
    state.enrollmentUserId = null;
    state.users = [];
    const res = await POST(req({ action: "commit" }));
    expect(res.status).toBe(200);
    expect(state.upserts[0]).toMatchObject({ tier: "A", xero_region: "za" });
  });

  it("a tier override still wins", async () => {
    const json = await (await POST(req({ tier: "C" }))).json();
    expect(json.tier).toBe("C");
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
