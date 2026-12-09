import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, filterValue, type FakeQuery } from "@/lib/testing/fake-supabase";

// App side of migration 458: checks that must see rows the caller's RLS
// hides now read through the service role. Nothing here touches a database.

const h = vi.hoisted(() => ({
  taken: new Set<string>(),
  adminQueries: [] as { table: string }[],
  sessionTouchedForms: 0,
  formCount: 0,
  campaignCount: 0,
  deleted: 0,
}));

vi.mock("@/lib/supabase/admin", async () => {
  const { createFakeSupabase, filterValue } = await import("@/lib/testing/fake-supabase");
  return {
    createAdminClient: () =>
      createFakeSupabase({
        resolve: (q) => {
          h.adminQueries.push({ table: q.table });
          if (q.table === "forms" || q.table === "event_feedback_forms") {
            if (q.head) return { data: null, count: h.formCount };
            const slug = filterValue(q, "eq", "slug") as string;
            return { data: h.taken.has(slug) ? { id: "x" } : null };
          }
          if (q.table === "campaign_labels") return { data: null, count: h.campaignCount };
          return { data: null };
        },
      }).client,
  };
});

vi.mock("@/lib/supabase/server", async () => {
  const { createFakeSupabase } = await import("@/lib/testing/fake-supabase");
  return {
    createClient: async () =>
      createFakeSupabase({
        user: { id: "u1" },
        resolve: (q) => {
          if (q.table === "forms") {
            h.sessionTouchedForms += 1;
            return { data: null, count: 0 }; // RLS would under-count to 0
          }
          if (q.table === "user_labels" && q.action === "delete") {
            h.deleted += 1;
            return { data: null, error: null };
          }
          return { data: null };
        },
      }).client,
  };
});
vi.mock("@/lib/api-auth", () => ({
  getAuthedUser: async () => ({ id: "u1" }),
  canManageComms: async () => true, // a communications.manage_labels user
}));
vi.mock("@/services/labels", () => ({
  getLabelById: async () => ({ data: { id: "l1", is_preset: false } }),
  updateLabel: async () => ({ data: null, error: null }),
  deleteLabel: async () => {
    h.deleted += 1;
    return { error: null };
  },
}));
vi.mock("@/lib/cached-reads", () => ({ revalidateLabelsCache: () => {} }));

beforeEach(() => {
  h.taken = new Set();
  h.adminQueries = [];
  h.sessionTouchedForms = 0;
  h.formCount = 0;
  h.campaignCount = 0;
  h.deleted = 0;
});

describe("slug clash checks use the service role", () => {
  it("forms: a clash the caller can't see still gets the -2 suffix", async () => {
    const { generateUniqueFormSlug } = await import("@/services/forms");
    h.taken.add("sunday-signup"); // another event's active form, hidden by RLS
    expect(await generateUniqueFormSlug("Sunday Signup")).toBe("sunday-signup-2");
    expect(h.adminQueries.every((q) => q.table === "forms")).toBe(true);
    expect(h.adminQueries).toHaveLength(2);
  });

  it("forms: counts up past several clashes", async () => {
    const { generateUniqueFormSlug } = await import("@/services/forms");
    ["a", "a-2", "a-3"].forEach((s) => h.taken.add(s));
    expect(await generateUniqueFormSlug("A")).toBe("a-4");
  });

  it("event feedback forms: a hidden clash gets the -2 suffix", async () => {
    const { generateUniqueFeedbackSlug } = await import("@/services/event-feedback");
    h.taken.add("send-night-team-feedback");
    expect(await generateUniqueFeedbackSlug("Send Night Team Feedback")).toBe(
      "send-night-team-feedback-2"
    );
    expect(h.adminQueries.every((q) => q.table === "event_feedback_forms")).toBe(true);
  });

  it("an explicit db is still honoured (tests / callers that already hold one)", async () => {
    const { generateUniqueFormSlug } = await import("@/services/forms");
    const own = createFakeSupabase({
      resolve: (q: FakeQuery) => ({ data: filterValue(q, "eq", "slug") === "x" ? { id: 1 } : null }),
    });
    expect(await generateUniqueFormSlug("x", own.client)).toBe("x-2");
    expect(h.adminQueries).toHaveLength(0);
  });
});

describe("DELETE /api/labels/[id] counts usage through the service role", () => {
  const del = async () => {
    const { DELETE } = await import("@/app/api/labels/[id]/route");
    return DELETE(new Request("http://localhost/api/labels/l1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "l1" }),
    });
  };

  it("reports forms the caller can't see and refuses the delete", async () => {
    h.formCount = 2;
    const res = await del();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/2 forms/);
    expect(h.sessionTouchedForms).toBe(0);
    expect(h.deleted).toBe(0);
  });

  it("deletes an unused label", async () => {
    const res = await del();
    expect(res.status).toBe(200);
    expect(h.deleted).toBe(1);
  });
});
