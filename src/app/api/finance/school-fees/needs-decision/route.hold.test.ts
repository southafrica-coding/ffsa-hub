import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeBillingDb, withUpdateHook, type Row } from "@/lib/testing/fake-billing-db";

// Resolving a held (needs_decision) charge moves it into the run, which emails
// when the school's emails are on. A charge on hold must stay out.
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => Object.assign(state.db as object, { auth: { getUser: async () => ({ data: { user: { id: "u-fin" } } }) } }),
}));
vi.mock("@/lib/api-auth", () => ({ canManageFinance: async () => true }));

import { GET, POST } from "./route";

const row = (id: string, extra: Row = {}): Row => ({
  id,
  status: "needs_decision",
  on_hold: false,
  decision_outcome: null,
  scheduled_generation_date: "2026-08-01",
  due_date: "2027-01-04",
  plan: { enrollment_id: "enr", program_id: "prog" },
  ...extra,
});

beforeEach(() => vi.clearAllMocks());

describe("held-charge queue and holds", () => {
  it("resolving skips a charge on hold", async () => {
    const db = createFakeBillingDb({ student_billing_schedule: [row("a"), row("h", { on_hold: true })] });
    state.db = db;
    const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ outcome: "issue_separately", ids: ["a", "h"] }) }));
    expect((await res.json()).resolved).toBe(1);
    const rows = Object.fromEntries(db.rows("student_billing_schedule").map((r) => [r.id, r]));
    expect(rows.a.status).toBe("scheduled");
    expect(rows.h).toMatchObject({ status: "needs_decision", decision_outcome: null, on_hold: true });
  });

  it("a charge put on hold between the read and the update is left alone", async () => {
    const db = createFakeBillingDb({ student_billing_schedule: [row("a")] });
    state.db = withUpdateHook(db, "student_billing_schedule", () => {
      db.rows("student_billing_schedule")[0].on_hold = true;
    });
    await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ outcome: "issue_separately", ids: ["a"] }) }));
    expect(db.rows("student_billing_schedule")[0]).toMatchObject({ status: "needs_decision", decision_outcome: null, on_hold: true });
  });

  it("only held-on-hold picked → 409, nothing changes", async () => {
    const db = createFakeBillingDb({ student_billing_schedule: [row("h", { on_hold: true })] });
    state.db = db;
    const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ outcome: "catch_up_single", ids: ["h"] }) }));
    expect(res.status).toBe(409);
    expect(db.writes).toEqual([]);
  });

  it("the queue leaves out charges on hold", async () => {
    state.db = createFakeBillingDb({ student_billing_schedule: [row("a"), row("h", { on_hold: true })] });
    const body = await (await GET(new Request("http://x/?programId=prog"))).json();
    expect(body.rows.map((r: Row) => r.id)).toEqual(["a"]);
  });
});
