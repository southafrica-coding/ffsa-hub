import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeBillingDb, type Row } from "@/lib/testing/fake-billing-db";

// The old fee-record path created AND had Xero email an invoice on assign and
// on every tier change. That stays in place for schools that are not on the
// new flow (billing_mode !== hub_scheduled). New-flow schools and held charges
// are blocked so the schedule (and a finance hold) stays in charge.
const state = vi.hoisted(() => ({ db: null as unknown }));
const xero = vi.hoisted(() => ({
  createAndSendInvoice: vi.fn(async () => ({ success: true, invoiceId: "x-new", invoiceNumber: "INV-1" })),
  voidInvoice: vi.fn(async () => ({ success: true })),
  getStoredTokens: vi.fn(async () => ({ access_token: "t" })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => Object.assign(state.db as object, { auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));
vi.mock("@/services/xero", () => ({ ...xero, getXeroRegionForStudent: () => "za" }));
vi.mock("@/services/school-fees", () => ({
  createStudentFee: vi.fn(async () => ({ data: { id: "fee-1" }, error: null })),
  updateStudentFee: vi.fn(async () => ({ data: { id: "fee-1" }, error: null })),
  getCountryTiers: vi.fn(),
  getFeeStructuresByProgram: vi.fn(),
}));

import { POST, PUT } from "./route";

const seed = (mode: string, extra: Record<string, Row[]> = {}) =>
  createFakeBillingDb({
    programs: [{ id: "prog", name: "Other School", billing_mode: mode, billing_emails_enabled: true }],
    users: [{ id: "stu", email: "student@example.test", first_name: "S", last_name: "T", nationality: "South Africa" }],
    student_fees: [
      {
        id: "fee-1",
        program_id: "prog",
        enrollment_id: "e1",
        user_id: "stu",
        tier: "B",
        xero_invoice_id: "x-old",
        users: { id: "stu", email: "student@example.test", first_name: "S", last_name: "T", nationality: "South Africa" },
      },
    ],
    ...extra,
  });

const held = {
  student_billing_plans: [{ id: "plan-1", program_id: "prog", enrollment_id: "e1", user_id: "stu" }],
  student_billing_schedule: [
    { id: "c1", plan_id: "plan-1", status: "scheduled", on_hold: true, label: "Deposit" },
  ],
};

const req = (method: string, body: Row) => new Request("http://x", { method, body: JSON.stringify(body) });

beforeEach(() => vi.clearAllMocks());

describe("student-fees: an external school is unchanged", () => {
  it("assigning a fee still creates a Xero invoice and has Xero email it", async () => {
    state.db = seed("external");
    const res = await POST(req("POST", { enrollment_id: "e1", user_id: "stu", program_id: "prog", tier: "B" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.xero?.skipped).toBeUndefined();
    expect(xero.createAndSendInvoice).toHaveBeenCalledTimes(1);
    const [, invoiceArgs] = xero.createAndSendInvoice.mock.calls[0] as unknown as [
      unknown,
      { studentFeeId: string; studentEmail: string; region: string },
    ];
    expect(invoiceArgs).toMatchObject({
      studentFeeId: "fee-1",
      studentEmail: "student@example.test",
      region: "za",
    });
  });

  it("a tier change still voids and recreates the Xero invoice", async () => {
    state.db = seed("external");
    xero.voidInvoice.mockResolvedValueOnce({ success: true });
    const res = await PUT(req("PUT", { id: "fee-1", tier: "A" }));
    expect((await res.json()).xero?.skipped).toBeUndefined();
    expect(xero.voidInvoice).toHaveBeenCalled();
    expect(xero.createAndSendInvoice).toHaveBeenCalledTimes(1);
  });
});

describe("student-fees: a new-flow school is blocked", () => {
  it("assigning a fee creates no Xero invoice and emails nobody", async () => {
    state.db = seed("hub_scheduled");
    const res = await POST(req("POST", { enrollment_id: "e1", user_id: "stu", program_id: "prog", tier: "B" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.xero.skipped).toMatch(/billing schedule/);
    expect(xero.createAndSendInvoice).not.toHaveBeenCalled();
  });

  it("a tier change neither voids nor recreates the Xero invoice", async () => {
    state.db = seed("hub_scheduled");
    const res = await PUT(req("PUT", { id: "fee-1", tier: "A" }));
    expect((await res.json()).xero.skipped).toMatch(/billing schedule/);
    expect(xero.voidInvoice).not.toHaveBeenCalled();
    expect(xero.createAndSendInvoice).not.toHaveBeenCalled();
  });
});

describe("student-fees: a held charge is blocked", () => {
  it("assigning a fee for a student with a held charge creates no Xero invoice", async () => {
    state.db = seed("external", held);
    const res = await POST(req("POST", { enrollment_id: "e1", user_id: "stu", program_id: "prog", tier: "B" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.xero.skipped).toMatch(/on hold/);
    expect(xero.createAndSendInvoice).not.toHaveBeenCalled();
  });

  it("a tier change for a held charge neither voids nor recreates the invoice", async () => {
    state.db = seed("external", held);
    const res = await PUT(req("PUT", { id: "fee-1", tier: "A" }));
    expect((await res.json()).xero.skipped).toMatch(/on hold/);
    expect(xero.voidInvoice).not.toHaveBeenCalled();
    expect(xero.createAndSendInvoice).not.toHaveBeenCalled();
  });
});
