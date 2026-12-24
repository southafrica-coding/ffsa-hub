import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockOpenDepartment, mockOpenFinance } = vi.hoisted(() => ({ mockOpenDepartment: vi.fn(), mockOpenFinance: vi.fn() }));
vi.mock("@/lib/departments/internal/open", () => ({
  openDepartment: mockOpenDepartment,
  isOpened: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/finance/receipts-access", () => ({
  openFinance: mockOpenFinance,
  isFinanceOpen: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/departments/receipt-xero-mapping-data", () => ({ suggestXeroMapping: async () => ({ mapping: null, error: null }) }));
vi.mock("@/lib/departments/receipt-files", () => ({ findPotentialDuplicate: async () => ({ match: null, error: null }) }));

import { PATCH as editReceipt } from "./[id]/route";
import { PATCH as decideReceipt } from "./[id]/decision/route";

const RID = "33333333-3333-4333-8333-333333333333";
type Upd = { table: string; patch: Record<string, unknown> };

function fakeAdmin(row: Record<string, unknown>, updates: Upd[] = []) {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      for (const m of ["select", "eq", "neq", "in", "gte", "lte", "is", "or", "order", "limit"]) chain[m] = self;
      const data = table === "department_receipts" ? row : table === "users" ? [] : null;
      chain.maybeSingle = async () => ({ data: table === "department_receipts" ? row : table === "base_payment_cards" ? { id: "c", is_active: true } : null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: Array.isArray(data) ? data : data ? [data] : [], error: null });
      chain.update = (patch: Record<string, unknown>) => {
        updates.push({ table, patch });
        if (table === "department_receipts") Object.assign(row, patch);
        return chain;
      };
      chain.insert = (r: unknown) => {
        updates.push({ table, patch: r as Record<string, unknown> });
        return chain;
      };
      return chain;
    },
  };
}

const placeholder = (extra: Record<string, unknown> = {}) => ({
  id: RID, department_id: "dept-1", submitted_by: "member-1", amount_cents: 1, currency: "ZAR", merchant: "Unknown vendor", receipt_date: "2026-12-24",
  storage_path: "slack/dept-1/x.jpg", category: "general", status: "needs_info", payment_method: "base_card", ocr_status: "skipped",
  ocr_extracted_json: null, xero_mapping_source: "unmapped", is_duplicate_dismissed: false, file_sha256: null, potential_duplicate_of_id: null,
  reimbursement_status: "not_applicable", ...extra,
});

function open(admin: unknown, userId = "member-1", access: Record<string, boolean> = { canSeeDepartmentDetail: true, canEditBudget: false }) {
  return { userId, department: { id: "dept-1", slug: "prayer-worship", name: "Prayer & Worship" }, access, admin, supabase: {} };
}
const params = { params: Promise.resolve({ slug: "prayer-worship", id: RID }) };
const patch = (body: unknown) => new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(body) });

describe("PATCH /api/departments/[slug]/receipts/[id] (PR #910 M1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenFinance.mockResolvedValue({ response: NextResponse.json({}, { status: 403 }) });
  });

  it("blocks resubmitting an unedited failed-OCR placeholder receipt", async () => {
    const updates: Upd[] = [];
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder(), updates)));
    const res = await editReceipt(patch({ status: "submitted" }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).unconfirmedFields).toEqual(["merchant", "amountCents"]);
    expect(updates).toHaveLength(0);
  });

  it("lets the submitter correct a needs_info receipt and resubmit it", async () => {
    const updates: Upd[] = [];
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder(), updates)));
    const res = await editReceipt(patch({ amountCents: 4599, merchant: "Checkers", receiptDate: "2026-12-20", notes: "Tea", status: "submitted" }), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.receipt).toMatchObject({ amountCents: 4599, merchant: "Checkers", status: "submitted" });
    const upd = updates.find((u) => u.table === "department_receipts")!.patch;
    expect(upd.ocr_extracted_json).toMatchObject({ _detailsConfirmed: true });
    expect(updates.some((u) => u.table === "department_receipt_audit_log")).toBe(true);
  });

  it("allows a real R0.01 receipt once the amount is confirmed", async () => {
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder({ merchant: "Engen" }))));
    const res = await editReceipt(patch({ amountCents: 1, status: "submitted" }), params);
    expect(res.status).toBe(200);
    expect((await res.json()).receipt.status).toBe("submitted");
  });

  it("still blocks a placeholder vendor even when the amount is fixed", async () => {
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder())));
    const res = await editReceipt(patch({ amountCents: 2500, status: "submitted" }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).unconfirmedFields).toEqual(["merchant"]);
  });

  it("refuses the submitter once the receipt is no longer needs_info", async () => {
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder({ status: "submitted" }))));
    expect((await editReceipt(patch({ amountCents: 100 }), params)).status).toBe(403);
  });

  it("refuses other department members who are not finance", async () => {
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder()), "other-member"));
    expect((await editReceipt(patch({ amountCents: 100 }), params)).status).toBe(403);
  });

  it("lets finance staff edit a needs_info receipt", async () => {
    mockOpenFinance.mockResolvedValue({ userId: "coreen", isFinanceStaff: true, isFinanceReader: true });
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder()), "coreen", { canSeeDepartmentDetail: false }));
    const res = await editReceipt(patch({ amountCents: 9900, merchant: "Makro" }), params);
    expect(res.status).toBe(200);
  });

  it("rejects status values other than submitted and invalid input", async () => {
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder())));
    expect((await editReceipt(patch({ status: "approved" }), params)).status).toBe(400);
    expect((await editReceipt(patch({ amountCents: -5 }), params)).status).toBe(400);
    expect((await editReceipt(patch({}), params)).status).toBe(400);
  });
});

describe("department decision route does not decide needs_info receipts", () => {
  it("returns 409 for a needs_info receipt", async () => {
    mockOpenDepartment.mockResolvedValue(open(fakeAdmin(placeholder()), "leader-1", { canSeeDepartmentDetail: true, canEditBudget: true }));
    const res = await decideReceipt(patch({ decision: "approve" }), params);
    expect(res.status).toBe(409);
  });
});
