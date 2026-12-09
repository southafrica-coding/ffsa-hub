import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeBillingDb, withUpdateHook, type Row } from "@/lib/testing/fake-billing-db";

// "Invoice now" re-dates the picked charges and runs the normal invoice run.
// With the school's emails ON that run emails, so a held charge must never be
// re-dated or passed to it.
const state = vi.hoisted(() => ({ db: null as unknown }));
const gen = vi.hoisted(() => ({ generateDueInvoices: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u-fin" } } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => state.db }));
vi.mock("@/lib/api-auth", () => ({ canManageFinance: async () => true }));
vi.mock("@/services/audit", () => ({ createAuditLog: vi.fn(async () => ({})) }));
vi.mock("@/services/billing-generation", () => gen);

import { POST } from "./route";

const charge = (id: string, extra: Row = {}): Row => ({
  id,
  status: "needs_decision",
  on_hold: false,
  plan_id: "plan-1",
  label: "Deposit",
  amount_zar: 15000,
  due_date: "2027-01-04",
  scheduled_generation_date: "2026-08-01",
  combined_group_key: null,
  student_billing_plans: { enrollment_id: "enr-1", program_id: "prog", xero_region: "za" },
  ...extra,
});

function seed(rows: Row[]) {
  return createFakeBillingDb({
    student_billing_schedule: rows,
    programs: [{ id: "prog", name: "FFX", billing_mode: "hub_scheduled", billing_emails_enabled: true, email_template_za_id: null, email_template_us_id: null }],
    invoice_email_templates: [],
  });
}
const post = (body: unknown) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  gen.generateDueInvoices.mockResolvedValue({ invoices: [] });
});

describe("invoice now and holds", () => {
  it("only the unheld charge is re-dated; the held one is untouched", async () => {
    const db = seed([charge("a"), charge("h", { on_hold: true })]);
    state.db = db;
    const res = await post({ enrollmentId: "enr-1", chargeIds: ["a", "h"], together: false });
    expect(res.status).toBe(200);
    const rows = Object.fromEntries(db.rows("student_billing_schedule").map((r) => [r.id, r]));
    expect(rows.a).toMatchObject({ status: "scheduled" });
    expect(rows.h).toMatchObject({ status: "needs_decision", scheduled_generation_date: "2026-08-01", on_hold: true });
  });

  it("a held charge alone is refused before the run", async () => {
    state.db = seed([charge("h", { on_hold: true })]);
    const res = await post({ enrollmentId: "enr-1", chargeIds: ["h"], together: false });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/on hold/);
    expect(gen.generateDueInvoices).not.toHaveBeenCalled();
  });

  it("the preview doesn't count held charges", async () => {
    state.db = seed([charge("a"), charge("h", { on_hold: true })]);
    const res = await post({ enrollmentId: "enr-1", chargeIds: ["a", "h"], together: false, preview: true });
    const body = await res.json();
    expect(body.total).toBe(15000);
    expect(body.willEmail).toBe(true);
    expect(gen.generateDueInvoices).not.toHaveBeenCalled();
  });
  it("a charge put on hold between the read and the re-date is left alone", async () => {
    const db = seed([charge("a")]);
    // Finance holds the charge in another tab just as this request re-dates it.
    state.db = withUpdateHook(db, "student_billing_schedule", () => {
      db.rows("student_billing_schedule")[0].on_hold = true;
    });
    await post({ enrollmentId: "enr-1", chargeIds: ["a"], together: false });
    expect(db.rows("student_billing_schedule")[0]).toMatchObject({
      status: "needs_decision",
      scheduled_generation_date: "2026-08-01",
      on_hold: true,
    });
  });
});
