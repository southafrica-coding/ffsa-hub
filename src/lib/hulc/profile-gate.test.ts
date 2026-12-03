import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/testing/fake-supabase";
import { hulcSkipsStaffProfileGate } from "./profile-gate";

function client(opts: { hulcRole?: boolean; roles?: string[]; memberships?: number; fail?: string }) {
  return createFakeSupabase({
    resolve: (q) => {
      if (opts.fail === q.table) return { error: { message: "x" } };
      if (q.table === "rpc:hulc_caller_has_role") return { data: opts.hulcRole === true };
      if (q.table === "user_roles") return { data: (opts.roles ?? []).map((name) => ({ roles: { name } })) };
      if (q.table === "staff_ministry_members") return { data: Array.from({ length: opts.memberships ?? 0 }, () => ({ staff_ministry_id: "m" })) };
      return { data: [] };
    },
  });
}

afterEach(() => vi.unstubAllEnvs());

describe("hulcSkipsStaffProfileGate", () => {
  it("never skips while the flag is off", async () => {
    const fake = client({ hulcRole: true });
    expect(await hulcSkipsStaffProfileGate(fake.client, "u1")).toBe(false);
    expect(fake.queries).toHaveLength(0);
  });

  it("skips only for a HULC-role-only person", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
  vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false"); // the gate is on by default; these tests are not about it
    expect(await hulcSkipsStaffProfileGate(client({ hulcRole: true }).client, "u1")).toBe(true);
    expect(await hulcSkipsStaffProfileGate(client({ hulcRole: false }).client, "u1")).toBe(false);
    expect(await hulcSkipsStaffProfileGate(client({ hulcRole: true, roles: ["admin"] }).client, "u1")).toBe(false);
    expect(await hulcSkipsStaffProfileGate(client({ hulcRole: true, memberships: 1 }).client, "u1")).toBe(false);
  });

  it("fails closed when a read fails", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
    for (const fail of ["user_roles", "staff_ministry_members", "rpc:hulc_caller_has_role"]) {
      expect(await hulcSkipsStaffProfileGate(client({ hulcRole: true, fail }).client, "u1")).toBe(false);
    }
  });
});
