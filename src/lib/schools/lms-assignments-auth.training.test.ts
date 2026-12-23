import { describe, expect, it, vi, beforeEach } from "vitest";
import { createFakeSupabase, type FakeQuery } from "@/lib/testing/fake-supabase";

// program-staff-access is mocked so each test decides canManage / isStaff.
const viewer = { canManage: false, isStaff: false };
vi.mock("@/lib/schools/program-staff-access", () => ({
  resolveProgramViewer: async (_s: unknown, userId: string) => ({
    userId,
    canManage: viewer.canManage,
    isStaff: viewer.isStaff,
    canManageFinance: false,
    hasSchoolsGrant: false,
    staffScoped: false,
    showFees: true,
  }),
}));

type Db = {
  userId: string | null;
  rpcManage?: boolean | "missing";
  userActive?: boolean;
  trainingMember?: boolean;
};
let db: Db = { userId: "u1" };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () =>
    createFakeSupabase({
      user: db.userId ? { id: db.userId } : null,
      resolve: (q: FakeQuery) => {
        if (q.rpc?.name === "lms_training_can_manage") {
          if (db.rpcManage === "missing") {
            return { error: { code: "PGRST202", message: "Could not find the function" } };
          }
          return { data: db.rpcManage === true };
        }
        if (q.table === "users") return { data: [{ is_active: db.userActive !== false }] };
        if (q.table === "staff_ministries") return { data: [{ id: "m-training", is_active: true }] };
        if (q.table === "staff_ministry_members") {
          return { data: db.trainingMember ? [{ staff_ministry_id: "m-training" }] : [] };
        }
        return { data: [] };
      },
    }).client,
}));

import { authorizeAssignments } from "./lms-assignments-auth";

const P = "11111111-1111-4111-8111-111111111111";

async function status(need: "edit" | "grade") {
  const res = await authorizeAssignments(P, need);
  return "response" in res ? res.response.status : 200;
}

describe("authorizeAssignments Training access (540 parity)", () => {
  beforeEach(() => {
    viewer.canManage = false;
    viewer.isStaff = false;
    db = { userId: "u-training" };
  });

  it("401 when signed out", async () => {
    db.userId = null;
    expect(await status("grade")).toBe(401);
  });

  it("lets a Training department member grade any school (540 rpc true)", async () => {
    db.rpcManage = true;
    expect(await status("grade")).toBe(200);
  });

  it("does not let a Training member edit assignments", async () => {
    db.rpcManage = true;
    expect(await status("edit")).toBe(403);
  });

  it("refuses a student / unrelated staff (540 rpc false)", async () => {
    db.rpcManage = false;
    db.trainingMember = true; // rpc is authoritative when present
    expect(await status("grade")).toBe(403);
  });

  it("falls back to active Training membership when 540 is not applied", async () => {
    db.rpcManage = "missing";
    db.trainingMember = true;
    expect(await status("grade")).toBe(200);
    db.trainingMember = false;
    expect(await status("grade")).toBe(403);
  });

  it("fallback refuses a deactivated Training member", async () => {
    db.rpcManage = "missing";
    db.trainingMember = true;
    db.userActive = false;
    expect(await status("grade")).toBe(403);
  });

  it("keeps existing school graders working without calling Training", async () => {
    viewer.isStaff = true;
    db.rpcManage = false;
    expect(await status("grade")).toBe(200);
  });
});
