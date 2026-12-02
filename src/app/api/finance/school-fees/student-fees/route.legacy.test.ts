import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeBillingDb, type Row } from "@/lib/testing/fake-billing-db";

// The old fee-record path created AND had Xero email an invoice on assign and
// on every tier change, ignoring billing settings and holds. It no longer
// touches Xero for any school.
const state = vi.hoisted(() => ({ db: null as unknown }));
const xero = vi.hoisted(() => ({
  createAndSendInvoice: vi.fn(),
  voidInvoice: vi.fn(),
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

const seed = (mode: string) =>
  createFakeBillingDb({
    programs: [{ id: "prog", name: "FFX", billing_mode: mode, billing_emails_enabled: true }],
    users: [{ id: "stu", email: "student@example.test", first_name: "S", last_name: "T", nationality: "South Africa" }],
    student_fees: [
      {
        id: "fee-1",
        program_id: "prog",
        tier: "B",
        xero_invoice_id: "x-old",
        users: { id: "stu", email: "student@example.test", first_name: "S", last_name: "T", nationality: "South Africa" },
      },
    ],
  });

const req = (method: string, body: Row) => new Request("http://x", { method, body: JSON.stringify(body) });

beforeEach(() => vi.clearAllMocks());

describe.each(["hub_scheduled", "external"])("student-fees for a %s school (emails on)", (mode) => {
  it("assigning a fee creates no Xero invoice and emails nobody", async () => {
    state.db = seed(mode);
    const res = await POST(req("POST", { enrollment_id: "e", user_id: "stu", program_id: "prog", tier: "B" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.xero.skipped).toBeTruthy();
    expect(xero.createAndSendInvoice).not.toHaveBeenCalled();
  });

  it("a tier change neither voids nor recreates the Xero invoice", async () => {
    state.db = seed(mode);
    const res = await PUT(req("PUT", { id: "fee-1", tier: "A" }));
    expect((await res.json()).xero.skipped).toBeTruthy();
    expect(xero.voidInvoice).not.toHaveBeenCalled();
    expect(xero.createAndSendInvoice).not.toHaveBeenCalled();
  });
});
