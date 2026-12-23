import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  canGradeProgram,
  isActiveTrainingDepartmentMember,
  isUuid,
  resolveLmsGraderAccess,
} from "./auth";

vi.mock("@/lib/auth/grant-scope", () => ({
  accountIsActive: vi.fn(),
}));

vi.mock("@/lib/auth/schools-program-access", () => ({
  getAccessibleSchoolsProgramIds: vi.fn(),
}));

import { accountIsActive } from "@/lib/auth/grant-scope";
import { getAccessibleSchoolsProgramIds } from "@/lib/auth/schools-program-access";

const mockedActive = vi.mocked(accountIsActive);
const mockedSchoolsAccess = vi.mocked(getAccessibleSchoolsProgramIds);

function makeFakeSupabase(opts: {
  trainingMinistryId?: string | null;
  isTrainingMember?: boolean;
  leaderPrograms?: string[];
  staffPrograms?: string[];
} = {}) {
  return {
    from(table: string) {
      if (table === "staff_ministries") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: opts.trainingMinistryId ? { id: opts.trainingMinistryId } : null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "staff_ministry_members") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: opts.isTrainingMember
                      ? { staff_ministry_id: opts.trainingMinistryId, status: "active" }
                      : null,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "program_leaders") {
        return {
          select: () => ({
            eq: async () => ({
              data: (opts.leaderPrograms ?? []).map((program_id) => ({ program_id })),
              error: null,
            }),
          }),
        };
      }
      if (table === "program_staff") {
        return {
          select: () => ({
            eq: async () => ({
              data: (opts.staffPrograms ?? []).map((program_id) => ({ program_id })),
              error: null,
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

describe("lms/auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates UUIDs", () => {
    expect(isUuid("11111111-2222-3333-4444-555555555555")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  it("denies inactive accounts even if they hold roles", async () => {
    mockedActive.mockResolvedValue(false);
    const db = makeFakeSupabase({ trainingMinistryId: "m1", isTrainingMember: true });
    const access = await resolveLmsGraderAccess(db, "u1");
    expect(access).toEqual({ authorized: false, scope: [], reasons: [] });
  });

  it("grants unscoped 'all' to admins / unscoped schools.* holders", async () => {
    mockedActive.mockResolvedValue(true);
    mockedSchoolsAccess.mockResolvedValue("all");
    const db = makeFakeSupabase();
    const access = await resolveLmsGraderAccess(db, "u-admin");
    expect(access.authorized).toBe(true);
    expect(access.scope).toBe("all");
    expect(access.reasons).toContain("unscoped_schools_or_admin");
  });

  it("grants unscoped 'all' to active Training department members", async () => {
    mockedActive.mockResolvedValue(true);
    mockedSchoolsAccess.mockResolvedValue([]);
    const db = makeFakeSupabase({ trainingMinistryId: "min-training", isTrainingMember: true });
    expect(await isActiveTrainingDepartmentMember(db, "u-train")).toBe(true);
    const access = await resolveLmsGraderAccess(db, "u-train");
    expect(access.authorized).toBe(true);
    expect(access.scope).toBe("all");
    expect(access.reasons).toContain("training_department_member");
  });

  it("merges program_leaders, program_staff, and program-scoped schools grants", async () => {
    mockedActive.mockResolvedValue(true);
    mockedSchoolsAccess.mockResolvedValue(["p-grant", "p-shared"]);
    const db = makeFakeSupabase({
      leaderPrograms: ["p-leader", "p-shared"],
      staffPrograms: ["p-staff"],
    });
    const access = await resolveLmsGraderAccess(db, "u-scoped");
    expect(access.authorized).toBe(true);
    expect(access.scope).toEqual(["p-grant", "p-leader", "p-shared", "p-staff"]);
    expect(canGradeProgram(access.scope, "p-staff")).toBe(true);
    expect(canGradeProgram(access.scope, "p-other")).toBe(false);
  });

  it("denies students / unauthorized callers with no grants or memberships", async () => {
    mockedActive.mockResolvedValue(true);
    mockedSchoolsAccess.mockResolvedValue([]);
    const db = makeFakeSupabase();
    const access = await resolveLmsGraderAccess(db, "u-student");
    expect(access).toEqual({ authorized: false, scope: [], reasons: [] });
  });
});
