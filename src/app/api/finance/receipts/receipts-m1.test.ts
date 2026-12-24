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

// ── M2 (review afdc34d0): split-sum order when amountCents changes ─────────
describe("M2: amount change with supplied splits uses delete -> update parent -> insert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenFinance.mockResolvedValue({ supabase: {}, userId: "coreen", isFinanceStaff: true, isFinanceReader: true });
  });

  type Op = string;
  const oldSplits = () => [
    { id: "s1", receipt_id: R1, department_id: "d1", budget_line_id: null, description: null, amount_cents: 2000, xero_account_code: null, xero_tracking_option: null, sort_order: 0 },
    { id: "s2", receipt_id: R1, department_id: "d1", budget_line_id: null, description: null, amount_cents: 3000, xero_account_code: null, xero_tracking_option: null, sort_order: 1 },
  ];

  /** Records write order and simulates 545's deferred split-sum checks at the end of each call. */
  function orderedAdmin(ops: Op[], opts: { failParentUpdate?: boolean; failSplitInsert?: boolean } = {}) {
    const rec = receipt(R1);
    let splits = oldSplits() as Array<Record<string, unknown>>;
    const sumOk = () => !splits.length || splits.reduce((t, s) => t + Number(s.amount_cents), 0) === Number(rec.amount_cents);
    const splitErr = { code: "23514", message: "Split amounts must add up to the receipt amount" };
    return {
      state: () => ({ amount: rec.amount_cents, splits: splits.map((s) => s.amount_cents) }),
      from(table: string) {
        let mode: "select" | "update" | "delete" | "insert" = "select";
        let payload: unknown = null;
        const chain: Record<string, unknown> = {};
        const self = () => chain;
        for (const m of ["select", "eq", "neq", "in", "gte", "lte", "is", "or", "order", "limit", "ilike"]) chain[m] = self;
        chain.update = (p: unknown) => { mode = "update"; payload = p; return chain; };
        chain.delete = () => { mode = "delete"; return chain; };
        chain.insert = (p: unknown) => { mode = "insert"; payload = p; return chain; };
        const run = () => {
          if (table === "department_receipt_splits") {
            if (mode === "delete") { ops.push("DELETE splits"); splits = []; return { data: [], error: null }; }
            if (mode === "insert") {
              const rows = (Array.isArray(payload) ? payload : [payload]) as Array<Record<string, unknown>>;
              const restoring = rows.some((r) => "sort_order" in r && rows.length === 2 && Number(r.amount_cents) === 2000);
              if (opts.failSplitInsert && !restoring) { ops.push("INSERT splits (failed)"); return { data: null, error: { message: "insert failed" } }; }
              ops.push("INSERT splits");
              splits = [...splits, ...rows];
              return sumOk() ? { data: rows, error: null } : { data: null, error: splitErr };
            }
            return { data: splits, error: null };
          }
          if (table === "department_receipts") {
            if (mode === "update") {
              ops.push("amount_cents" in (payload as object) ? "UPDATE department_receipts" : "UPDATE department_receipts (duplicate flag)");
              if (opts.failParentUpdate) return { data: null, error: { message: "update failed" } };
              const prev = { ...rec };
              Object.assign(rec, payload as object);
              if (!sumOk()) { Object.assign(rec, prev); return { data: null, error: splitErr }; }
              return { data: [rec], error: null };
            }
            return { data: [rec], error: null };
          }
          return { data: [], error: null };
        };
        // Return copies so later mutations of the stored row do not rewrite what the route already read.
        const cp = (d: unknown) => (Array.isArray(d) ? d.map((x) => ({ ...(x as object) })) : d && typeof d === "object" ? { ...(d as object) } : d);
        const single = async () => { const r = run(); const d = cp(r.data); return { data: Array.isArray(d) ? d[0] ?? null : d, error: r.error }; };
        chain.maybeSingle = single;
        chain.single = single;
        chain.then = (resolve: (v: unknown) => void) => { const r = run(); resolve({ ...r, data: cp(r.data) }); };
        return chain;
      },
    };
  }

  // Only the split writes and the parent update that carries the new amount; the later duplicate-flag update is not part of the order.
  const writes = (ops: Op[]) => ops.filter((o) => o.includes("splits") || o === "UPDATE department_receipts");

  it("resizing splits: DELETE splits -> UPDATE department_receipts -> INSERT splits", async () => {
    const ops: Op[] = [];
    const admin = orderedAdmin(ops);
    adminHolder.admin = admin;
    const res = await recode(req({ amountCents: 6000, splits: [{ amountCents: 3000 }, { amountCents: 3000 }] }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBe(200);
    expect(writes(ops)).toEqual(["DELETE splits", "UPDATE department_receipts", "INSERT splits"]);
    expect(admin.state()).toEqual({ amount: 6000, splits: [3000, 3000] });
  });

  for (const clear of [[], null] as const) {
    it(`clearing splits with splits: ${JSON.stringify(clear)} while the amount changes uses the same order`, async () => {
      const ops: Op[] = [];
      const admin = orderedAdmin(ops);
      adminHolder.admin = admin;
      const res = await recode(req({ amountCents: 6000, splits: clear }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
      expect(res.status).toBe(200);
      expect(writes(ops)).toEqual(["DELETE splits", "UPDATE department_receipts"]);
      expect(admin.state()).toEqual({ amount: 6000, splits: [] });
    });
  }

  it("restores the old splits when the parent update fails", async () => {
    const ops: Op[] = [];
    const admin = orderedAdmin(ops, { failParentUpdate: true });
    adminHolder.admin = admin;
    const res = await recode(req({ amountCents: 6000, splits: [{ amountCents: 3000 }, { amountCents: 3000 }] }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(writes(ops)).toEqual(["DELETE splits", "UPDATE department_receipts", "INSERT splits"]);
    expect(admin.state()).toEqual({ amount: 5000, splits: [2000, 3000] });
  });

  it("reverts the parent and restores the old splits when inserting the new splits fails", async () => {
    const ops: Op[] = [];
    const admin = orderedAdmin(ops, { failSplitInsert: true });
    adminHolder.admin = admin;
    const res = await recode(req({ amountCents: 6000, splits: [{ amountCents: 3000 }, { amountCents: 3000 }] }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(writes(ops)).toEqual([
      "DELETE splits",
      "UPDATE department_receipts",
      "INSERT splits (failed)",
      "UPDATE department_receipts",
      "DELETE splits",
      "INSERT splits",
    ]);
    expect(admin.state()).toEqual({ amount: 5000, splits: [2000, 3000] });
  });

  it("keeps the existing order when splits are replaced without changing the amount", async () => {
    const ops: Op[] = [];
    adminHolder.admin = orderedAdmin(ops);
    const res = await recode(req({ splits: [{ amountCents: 2500 }, { amountCents: 2500 }] }, "PATCH"), { params: Promise.resolve({ id: R1 }) });
    expect(res.status).toBe(200);
    expect(writes(ops)).toEqual(["DELETE splits", "INSERT splits"]);
  });
});
