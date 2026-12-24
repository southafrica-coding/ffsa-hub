import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockOpenFinance, adminHolder } = vi.hoisted(() => ({ mockOpenFinance: vi.fn(), adminHolder: { admin: null as unknown } }));
vi.mock("@/lib/finance/receipts-access", () => ({
  openFinance: mockOpenFinance,
  isFinanceOpen: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminHolder.admin }));

import { POST as batchApprove } from "./batch-approve/route";
import { PATCH as recode } from "./[id]/coding/route";
import { POST as markPaid } from "../reimbursements/mark-paid/route";
import { GET as exportCsv } from "./export.csv/route";

const R1 = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";

function finance(userId = "coreen", staff = true) {
  return { supabase: {}, userId, isFinanceStaff: staff, isFinanceReader: true };
}

function fakeAdmin(tables: Record<string, unknown[]>, updates: Array<{ table: string; patch: Record<string, unknown> }> = [], inserts: Array<{ table: string; row: unknown }> = []) {
  return {
    from(table: string) {
      const rows = tables[table] ?? [];
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      for (const m of ["select", "eq", "neq", "in", "gte", "lte", "is", "or", "order", "limit"]) chain[m] = self;
      chain.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      chain.single = async () => ({ data: rows[0] ?? null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
      chain.update = (patch: Record<string, unknown>) => {
        updates.push({ table, patch });
        return chain;
      };
      chain.insert = (row: unknown) => {
        inserts.push({ table, row });
        return chain;
      };
      chain.delete = self;
      return chain;
    },
  };
}

const receipt = (id: string, submittedBy: string, extra: Record<string, unknown> = {}) => ({
  id, department_id: "d1", submitted_by: submittedBy, amount_cents: 5000, currency: "ZAR", merchant: "Engen", receipt_date: "2026-12-20",
  storage_path: "d1/u/x.jpg", category: "general", status: "submitted", payment_method: "base_card", reimbursement_status: "not_applicable",
  is_duplicate_dismissed: false, source_channel: "hub", ocr_status: "skipped", ...extra,
});

const req = (body: unknown, method = "POST") => new Request("http://localhost/x", { method, body: JSON.stringify(body) });

describe("finance batch approve", () => {
  beforeEach(() => vi.clearAllMocks());

  it("refuses the whole batch with 403 when the approver submitted one of the receipts", async () => {
    const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member"), receipt(R2, "coreen")] }, updates);
    mockOpenFinance.mockResolvedValue(finance("coreen"));
    const res = await batchApprove(req({ receiptIds: [R1, R2] }));
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it("approves submitted receipts and writes an audit entry", async () => {
    const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
    const inserts: Array<{ table: string; row: unknown }> = [];
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member")] }, updates, inserts);
    mockOpenFinance.mockResolvedValue(finance("coreen"));
    const res = await batchApprove(req({ receiptIds: [R1], syncToXero: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.approvedCount).toBe(1);
    expect(updates[0].patch).toMatchObject({ status: "approved", reviewed_by: "coreen" });
    expect(body.results[0].xero.skipped).toBe("skipped_bank_feed"); // base_card: reconciled from bank feeds, never posted
    expect(inserts.some((i) => i.table === "department_receipt_audit_log")).toBe(true);
  });

  it("passes through access denials", async () => {
    mockOpenFinance.mockResolvedValue({ response: NextResponse.json({ error: "Only finance staff can do this" }, { status: 403 }) });
    expect((await batchApprove(req({ receiptIds: [R1] }))).status).toBe(403);
  });

  it("rejects invalid ids", async () => {
    mockOpenFinance.mockResolvedValue(finance());
    expect((await batchApprove(req({ receiptIds: ["nope"] }))).status).toBe(400);
  });
});

describe("finance coding", () => {
  beforeEach(() => vi.clearAllMocks());
  it("rejects splits that do not add up", async () => {
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member")] });
    mockOpenFinance.mockResolvedValue(finance());
    const res = await recode(req({ splits: [{ amountCents: 1000 }, { amountCents: 1000 }] }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBe(400);
  });
  it("marks manual coding and dismisses duplicates", async () => {
    const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member")] }, updates);
    mockOpenFinance.mockResolvedValue(finance());
    const res = await recode(req({ xeroAccountCode: "400", dismissDuplicate: true }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBe(200);
    expect(updates[0].patch).toMatchObject({ xero_account_code: "400", xero_mapping_source: "manual", is_duplicate_dismissed: true });
  });
  it("refuses recoding a synced receipt", async () => {
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member", { status: "synced_xero" })] });
    mockOpenFinance.mockResolvedValue(finance());
    const res = await recode(req({ xeroAccountCode: "400" }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBe(409);
  });
});

describe("reimbursements mark-paid", () => {
  beforeEach(() => vi.clearAllMocks());
  it("marks owed reimbursements paid with the reference", async () => {
    const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member", { status: "approved", payment_method: "personal_reimbursement", reimbursement_status: "owed" })] }, updates);
    mockOpenFinance.mockResolvedValue(finance());
    const res = await markPaid(req({ receiptIds: [R1], reference: "EFT-123" }));
    expect(res.status).toBe(200);
    expect((await res.json()).paidCount).toBe(1);
    expect(updates[0].patch).toMatchObject({ reimbursement_status: "paid", reimbursement_reference: "EFT-123", reimbursed_by: "coreen" });
  });
  it("skips receipts that are not reimbursements", async () => {
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member", { status: "approved" })] });
    mockOpenFinance.mockResolvedValue(finance());
    const body = await (await markPaid(req({ receiptIds: [R1], reference: "EFT-1" }))).json();
    expect(body.results[0]).toMatchObject({ paid: false, error: "not_a_reimbursement" });
  });
});

describe("CSV export", () => {
  it("returns CSV with safe escaping", async () => {
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, "member", { merchant: "=HYPERLINK(1)" })] });
    mockOpenFinance.mockResolvedValue(finance());
    const res = await exportCsv(new Request("http://localhost/api/finance/receipts/export.csv"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = await res.text();
    expect(text.split("\r\n")[0]).toBe("Date,Vendor,Amount,Currency,Payment Method,Card / Bank Account,Department,Xero Account Code,Xero Account Name,Tracking Category,Tracking Option,Tax Type,Budget Line,Reference,Status,Submitted By,Receipt ID");
    expect(text).toContain("'=HYPERLINK(1)");
  });
  it("rejects bad date filters", async () => {
    mockOpenFinance.mockResolvedValue(finance());
    expect((await exportCsv(new Request("http://localhost/x?from=2026-13-01"))).status).toBe(400);
  });
});
