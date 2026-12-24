import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockOpenFinance, adminHolder } = vi.hoisted(() => ({ mockOpenFinance: vi.fn(), adminHolder: { admin: null as unknown } }));
vi.mock("@/lib/finance/receipts-access", () => ({
  openFinance: mockOpenFinance,
  isFinanceOpen: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminHolder.admin }));

import { POST as batchApprove } from "./batch-approve/route";
import { PATCH as recode } from "./[id]/coding/route";

const R1 = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";

type Upd = { table: string; patch: Record<string, unknown> };

function fakeAdmin(tables: Record<string, unknown[]>, updates: Upd[] = []) {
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
        Object.assign(rows[0] as object, patch);
        return chain;
      };
      chain.insert = self;
      chain.delete = self;
      return chain;
    },
  };
}

const receipt = (id: string, extra: Record<string, unknown> = {}) => ({
  id, department_id: "d1", submitted_by: "member", amount_cents: 5000, currency: "ZAR", merchant: "Engen", receipt_date: "2026-12-20",
  storage_path: "d1/u/x.jpg", category: "general", status: "submitted", payment_method: "base_card", reimbursement_status: "not_applicable",
  is_duplicate_dismissed: false, source_channel: "hub", ocr_status: "done", ocr_extracted_json: {}, xero_mapping_source: "auto", ...extra,
});
const req = (body: unknown, method = "POST") => new Request("http://localhost/x", { method, body: JSON.stringify(body) });

describe("M1: batch-approve only approves submitted receipts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenFinance.mockResolvedValue({ supabase: {}, userId: "coreen", isFinanceStaff: true, isFinanceReader: true });
  });

  it("returns a per-item needs_info error and does not approve it", async () => {
    const updates: Upd[] = [];
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, { status: "needs_info" })] }, updates);
    const res = await batchApprove(req({ receiptIds: [R1] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.approvedCount).toBe(0);
    expect(body.results[0]).toMatchObject({ receiptId: R1, status: "needs_info", approved: false, error: "needs_info" });
    expect(updates.filter((u) => u.table === "department_receipts")).toHaveLength(0);
  });

  it("still approves submitted receipts", async () => {
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R2)] });
    const body = await (await batchApprove(req({ receiptIds: [R2] }))).json();
    expect(body.approvedCount).toBe(1);
  });
});

describe("M1: finance coding can correct amount, merchant and date", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenFinance.mockResolvedValue({ supabase: {}, userId: "coreen", isFinanceStaff: true, isFinanceReader: true });
  });

  it("updates amountCents, merchant and receiptDate and marks the details confirmed", async () => {
    const updates: Upd[] = [];
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, { status: "needs_info", amount_cents: 1, merchant: "Unknown vendor", ocr_status: "skipped" })] }, updates);
    const res = await recode(req({ amountCents: 12345, merchant: "Builders", receiptDate: "2026-12-21" }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBe(200);
    const patch = updates.find((u) => u.table === "department_receipts")!.patch;
    expect(patch).toMatchObject({ amount_cents: 12345, merchant: "Builders", receipt_date: "2026-12-21", ocr_extracted_json: { _detailsConfirmed: true } });
    const body = await res.json();
    expect(body.receipt).toMatchObject({ amountCents: 12345, merchant: "Builders" });
  });

  it("validates the new amount and date", async () => {
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1)] });
    expect((await recode(req({ amountCents: 0 }, "PATCH"), { params: Promise.resolve({ id: R1 }) })).status).toBe(400);
    expect((await recode(req({ receiptDate: "2026-02-30" }, "PATCH"), { params: Promise.resolve({ id: R1 }) })).status).toBe(400);
    expect((await recode(req({ merchant: "  " }, "PATCH"), { params: Promise.resolve({ id: R1 }) })).status).toBe(400);
  });

  it("refuses an amount change that leaves existing splits unbalanced", async () => {
    const updates: Upd[] = [];
    adminHolder.admin = fakeAdmin({
      department_receipts: [receipt(R1)],
      department_receipt_splits: [{ id: "s1", receipt_id: R1, department_id: "d1", budget_line_id: null, amount_cents: 2000 }, { id: "s2", receipt_id: R1, department_id: "d1", budget_line_id: null, amount_cents: 3000 }],
    }, updates);
    const res = await recode(req({ amountCents: 6000 }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBe(400);
    expect(updates).toHaveLength(0);
    const ok = await recode(req({ amountCents: 6000, splits: [{ amountCents: 3000 }, { amountCents: 3000 }] }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(ok.status).toBe(200);
  });

  it("refuses content edits on a receipt synced to Xero", async () => {
    adminHolder.admin = fakeAdmin({ department_receipts: [receipt(R1, { status: "synced_xero" })] });
    expect((await recode(req({ amountCents: 100 }, "PATCH"), { params: Promise.resolve({ id: R1 }) })).status).toBe(409);
  });
});
