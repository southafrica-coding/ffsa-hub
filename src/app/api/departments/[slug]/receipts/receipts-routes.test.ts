import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockOpenDepartment } = vi.hoisted(() => ({ mockOpenDepartment: vi.fn() }));
vi.mock("@/lib/departments/internal/open", () => ({
  openDepartment: mockOpenDepartment,
  isOpened: (r: Record<string, unknown>) => !("response" in r),
}));

import { GET as listReceipts, POST as createReceipt } from "./route";
import { PATCH as decideReceipt } from "./[id]/decision/route";

const RID = "33333333-3333-4333-8333-333333333333";
const row = { id: RID, department_id: "dept-1", submitted_by: "member-1", amount_cents: 5500, merchant: "Woolworths", receipt_date: "2026-12-23", storage_path: "receipts/pw/rec-1.jpg", category: "Hospitality", status: "submitted", xero_ref: null, created_at: null };

function listChain(eqCalls: Array<[string, unknown]>) {
  const chain = {
    select: () => chain,
    eq: (c: string, v: unknown) => { eqCalls.push([c, v]); return chain; },
    order: () => chain,
    then: (resolve: (v: unknown) => void) => resolve({ data: [row], error: null }),
  };
  return chain;
}

function opened(access: Record<string, boolean>, admin: unknown, userId = "member-1") {
  return { userId, department: { id: "dept-1", slug: "prayer-worship", name: "Prayer & Worship" }, access, admin };
}
const usersTable = { select: () => ({ in: async () => ({ data: [{ id: "member-1", first_name: "Ana", last_name: "D" }] }) }) };

describe("department receipts API routes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("scopes GET to the caller's own receipts for regular members", async () => {
    const eqCalls: Array<[string, unknown]> = [];
    const chain = listChain(eqCalls);
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: true, canSeeBudget: false, canEditBudget: false }, { from: (t: string) => (t === "users" ? usersTable : chain) }));
    const res = await listReceipts(new Request("http://localhost/x"), { params: Promise.resolve({ slug: "prayer-worship" }) });
    expect(res.status).toBe(200);
    expect(eqCalls).toContainEqual(["submitted_by", "member-1"]);
    const body = await res.json();
    expect(body.canReview).toBe(false);
    expect(body.summary.totalAmountCents).toBe(5500);
  });

  it("lets budget viewers see all receipts, but canReview is true only for reviewers", async () => {
    const eqCalls: Array<[string, unknown]> = [];
    const chain = listChain(eqCalls);
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: true, canSeeBudget: true, canEditBudget: false }, { from: (t: string) => (t === "users" ? usersTable : chain) }, "fin-1"));
    const res = await listReceipts(new Request("http://localhost/x"), { params: Promise.resolve({ slug: "prayer-worship" }) });
    expect((await res.json()).canReview).toBe(false);
    expect(eqCalls.some(([c]) => c === "submitted_by")).toBe(false);
  });

  it("rejects invalid status filters", async () => {
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: true }, {}));
    const res = await listReceipts(new Request("http://localhost/x?status=paid"), { params: Promise.resolve({ slug: "prayer-worship" }) });
    expect(res.status).toBe(400);
  });

  it("creates a receipt as submitted", async () => {
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: true, canSeeBudget: false, canEditBudget: false }, {
      from: (t: string) => t === "users" ? usersTable : { insert: () => ({ select: () => ({ single: async () => ({ data: { ...row, amount_cents: 8900 }, error: null }) }) }) },
    }));
    const res = await createReceipt(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ amountCents: 8900, merchant: "Builders", receiptDate: "2026-12-23", storagePath: "dept-1/member-1/rec-2.jpg", category: "Gear" }) }), { params: Promise.resolve({ slug: "prayer-worship" }) });
    expect(res.status).toBe(201);
    expect((await res.json()).receipt.status).toBe("submitted");
  });

  it("blocks budget-only viewers from submitting", async () => {
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: false, canSeeBudget: true }, {}));
    const res = await createReceipt(new Request("http://localhost/x", { method: "POST", body: "{}" }), { params: Promise.resolve({ slug: "prayer-worship" }) });
    expect(res.status).toBe(403);
  });

  it("returns 503 when the receipts table does not exist yet", async () => {
    const chain = { select: () => chain, eq: () => chain, order: () => chain, then: (r: (v: unknown) => void) => r({ data: null, error: { code: "42P01" } }) };
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: true }, { from: () => chain }));
    const res = await listReceipts(new Request("http://localhost/x"), { params: Promise.resolve({ slug: "prayer-worship" }) });
    expect(res.status).toBe(503);
  });

  function decisionAdmin(claimed: unknown[], updates: Array<Record<string, unknown>> = [], existing: Record<string, unknown> = row) {
    return {
      from: () => ({
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: existing, error: null }) }) }) }),
        update: (patch: Record<string, unknown>) => { updates.push(patch); return { eq: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: claimed, error: null }) }) }) }) }; },
      }),
    };
  }

  it("approves without touching Xero by default and stores the review audit columns", async () => {
    const updates: Array<Record<string, unknown>> = [];
    mockOpenDepartment.mockResolvedValue(opened({ canSeeBudget: true, canEditBudget: true }, decisionAdmin([{ ...row, status: "approved" }], updates), "leader-1"));
    const res = await decideReceipt(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ decision: "approve", note: "ok", syncToXero: true }) }), { params: Promise.resolve({ slug: "prayer-worship", id: RID }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.receipt.status).toBe("approved");
    expect(body.xero.attempted).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ status: "approved", reviewed_by: "leader-1", decision_note: "ok" });
    expect(typeof updates[0].reviewed_at).toBe("string");
    expect(body.decision.decidedAt).toBe(updates[0].reviewed_at);
  });

  it("rejects self-approval with 403 and writes nothing", async () => {
    const updates: Array<Record<string, unknown>> = [];
    mockOpenDepartment.mockResolvedValue(opened({ canSeeBudget: true, canEditBudget: true }, decisionAdmin([{ ...row, status: "approved" }], updates, { ...row, submitted_by: "leader-1" }), "leader-1"));
    const res = await decideReceipt(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ decision: "approve" }) }), { params: Promise.resolve({ slug: "prayer-worship", id: RID }) });
    expect(res.status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it("returns 409 when another reviewer already decided", async () => {
    mockOpenDepartment.mockResolvedValue(opened({ canSeeBudget: true, canEditBudget: true }, decisionAdmin([]), "leader-1"));
    const res = await decideReceipt(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ decision: "reject" }) }), { params: Promise.resolve({ slug: "prayer-worship", id: RID }) });
    expect(res.status).toBe(409);
  });

  it("forbids finance viewers who cannot edit the budget", async () => {
    mockOpenDepartment.mockResolvedValue(opened({ canSeeBudget: true, canEditBudget: false }, {}, "fin-1"));
    const res = await decideReceipt(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ decision: "approve" }) }), { params: Promise.resolve({ slug: "prayer-worship", id: RID }) });
    expect(res.status).toBe(403);
  });

  it("propagates openDepartment denials", async () => {
    mockOpenDepartment.mockResolvedValue({ response: NextResponse.json({ error: "Department not found" }, { status: 404 }) });
    const res = await decideReceipt(new Request("http://localhost/x", { method: "PATCH", body: "{}" }), { params: Promise.resolve({ slug: "prayer-worship", id: RID }) });
    expect(res.status).toBe(404);
  });
});

describe("storage_path ownership (545 v2, Hub Review #909 M1)", () => {
  beforeEach(() => vi.clearAllMocks());
  const post = (storagePath: string) =>
    createReceipt(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ amountCents: 1000, merchant: "Engen", receiptDate: "2026-12-23", storagePath, category: "Fuel" }) }), { params: Promise.resolve({ slug: "prayer-worship" }) });

  it("rejects paths under another user or another department with 403 and inserts nothing", async () => {
    const insert = vi.fn();
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: true }, { from: () => ({ insert }) }));
    for (const p of ["dept-1/member-2/rec.jpg", "dept-2/member-1/rec.jpg", "member-2/rec.jpg", "receipts/pw/rec.jpg"]) {
      expect((await post(p)).status).toBe(403);
    }
    expect((await post("member-1/../member-2/rec.jpg")).status).toBe(400); // unsafe path rejected by #903 validation
    expect(insert).not.toHaveBeenCalled();
  });

  it("accepts <submitted_by>/<file> paths", async () => {
    mockOpenDepartment.mockResolvedValue(opened({ canSeeDepartmentDetail: true }, {
      from: (t: string) => t === "users" ? usersTable : { insert: () => ({ select: () => ({ single: async () => ({ data: row, error: null }) }) }) },
    }));
    expect((await post("member-1/rec-3.jpg")).status).toBe(201);
  });
});
