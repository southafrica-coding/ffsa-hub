import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/testing/fake-supabase";
import { isHulcFieldOnly, isHulcHome, viewerCanUseHulcFollowUp } from "./hulc-access";
import { loadMinistryAccess } from "./access";

type Answers = { isAdmin?: boolean | "error"; hulcRole?: boolean | "error" | "throw"; dept?: boolean };

function client(answers: Answers) {
  const fake = createFakeSupabase({
    resolve: (q) => {
      if (q.table === "rpc:is_admin") return answers.isAdmin === "error" ? { error: { message: "x" } } : { data: answers.isAdmin === true };
      if (q.table === "rpc:hulc_caller_has_role") {
        if (answers.hulcRole === "throw") throw new Error("boom");
        return answers.hulcRole === "error" ? { error: { message: "missing function" } } : { data: answers.hulcRole === true };
      }
      if (q.table.startsWith("rpc:dept_can_")) return { data: answers.dept === true };
      return { data: [] };
    },
  });
  const rpcs = () => fake.queries.map((q) => q.table).filter((t) => t.startsWith("rpc:"));
  return { client: fake.client, rpcs };
}

afterEach(() => vi.unstubAllEnvs());

describe("viewerCanUseHulcFollowUp", () => {
  it("makes no RPC unless this is the HULC home and the flag is exactly 'true'", async () => {
    const off = client({ isAdmin: true, hulcRole: true });
    expect(await viewerCanUseHulcFollowUp(off.client, "hulk")).toBe(false);
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
  vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false"); // the gate is on by default; these tests are not about it
    expect(await viewerCanUseHulcFollowUp(off.client, "media")).toBe(false);
    expect(await viewerCanUseHulcFollowUp(off.client, undefined)).toBe(false);
    expect(off.rpcs()).toEqual([]);
    expect(isHulcHome("hulk")).toBe(true);
    expect(isHulcHome("HULK")).toBe(false);
  });

  it("is true for an FFSA admin or a live HULC role", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
    expect(await viewerCanUseHulcFollowUp(client({ isAdmin: true }).client, "hulk")).toBe(true);
    expect(await viewerCanUseHulcFollowUp(client({ hulcRole: true }).client, "hulk")).toBe(true);
    expect(await viewerCanUseHulcFollowUp(client({}).client, "hulk")).toBe(false);
  });

  it("fails closed on an error, a throw, or a missing function", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
    for (const hulcRole of ["error", "throw"] as const) {
      expect(await viewerCanUseHulcFollowUp(client({ isAdmin: "error", hulcRole }).client, "hulk")).toBe(false);
    }
  });

  it("field-only means Follow-up with no detail and no budget", () => {
    expect(isHulcFieldOnly({ canUseHulcFollowUp: true, canSeeDepartmentDetail: false, canSeeBudget: false })).toBe(true);
    expect(isHulcFieldOnly({ canUseHulcFollowUp: true, canSeeDepartmentDetail: true, canSeeBudget: false })).toBe(false);
    expect(isHulcFieldOnly({ canSeeDepartmentDetail: false, canSeeBudget: false })).toBe(false);
  });
});

describe("loadMinistryAccess: the HULC hook", () => {
  it("a HULC-role-only viewer is not denied the HULC home, and gets no detail or budget", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
    const result = await loadMinistryAccess(client({ hulcRole: true }).client, "m1", { slug: "hulk" });
    expect(result).toMatchObject({
      ok: true,
      denied: false,
      access: { canUseHulcFollowUp: true, canSeeDepartmentDetail: false, canSeeBudget: false, canEditBudget: false, canEditRocks: false },
    });
  });

  it("other departments, and the flag off, are unchanged", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
    const other = client({ hulcRole: true });
    expect(await loadMinistryAccess(other.client, "m1", { slug: "media" })).toMatchObject({ ok: true, denied: true, access: { canUseHulcFollowUp: false } });
    expect(other.rpcs()).not.toContain("rpc:hulc_caller_has_role");
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "");
    expect(await loadMinistryAccess(client({ hulcRole: true }).client, "m1", { slug: "hulk" })).toMatchObject({ denied: true });
    expect(await loadMinistryAccess(client({ dept: true }).client, "m1")).toMatchObject({ denied: false, access: { canSeeBudget: true, canUseHulcFollowUp: false } });
  });
});
