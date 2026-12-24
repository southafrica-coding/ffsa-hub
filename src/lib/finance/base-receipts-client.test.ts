import { describe, expect, it, vi, afterEach } from "vitest";
import {
  activeBudgetLines,
  batchApprove,
  budgetImpactCopy,
  centsFromRandInput,
  checkUploadFile,
  fetchFunnel,
  formatRand,
  friendlyError,
  lineProgress,
  ownReceiptIds,
  paymentMethodLabel,
  receiptStatusLabel,
  splitRemainingCents,
  uploadReceiptFile,
  urls,
  validateSplits,
} from "./base-receipts-client";

afterEach(() => vi.unstubAllGlobals());

describe("contract URLs", () => {
  it("matches the API contract verbatim", () => {
    expect(urls.deptUpload("prayer worship")).toBe("/api/departments/prayer%20worship/receipts/upload");
    expect(urls.deptReceipts("pw")).toBe("/api/departments/pw/receipts");
    expect(urls.budgets("pw")).toBe("/api/departments/pw/budgets");
    expect(urls.budget("pw", "b1")).toBe("/api/departments/pw/budgets/b1");
    expect(urls.lines("pw", "b1")).toBe("/api/departments/pw/budgets/b1/lines");
    expect(urls.line("pw", "b1", "l1")).toBe("/api/departments/pw/budgets/b1/lines/l1");
    expect(urls.cards()).toBe("/api/finance/payment-cards");
    expect(urls.cards(true)).toBe("/api/finance/payment-cards?includeInactive=true");
    expect(urls.card("c1")).toBe("/api/finance/payment-cards/c1");
    expect(urls.xeroSync()).toBe("/api/finance/xero/sync-accounts");
    expect(urls.xeroAccounts()).toBe("/api/finance/xero/accounts");
    expect(urls.xeroRules("d1")).toBe("/api/finance/xero/rules?departmentId=d1");
    expect(urls.xeroRule("r1")).toBe("/api/finance/xero/rules/r1");
    expect(urls.funnel("flagged")).toBe("/api/finance/receipts/funnel?stage=flagged");
    expect(urls.coding("x")).toBe("/api/finance/receipts/x/coding");
    expect(urls.batchApprove()).toBe("/api/finance/receipts/batch-approve");
    expect(urls.settings()).toBe("/api/finance/receipts/settings");
    expect(urls.reimbursements()).toBe("/api/finance/reimbursements?status=owed");
    expect(urls.markPaid()).toBe("/api/finance/reimbursements/mark-paid");
    expect(urls.exportCsv()).toBe("/api/finance/receipts/export.csv");
  });
});

describe("labels", () => {
  it("humanizes every receipt status", () => {
    expect(receiptStatusLabel("needs_info")).toBe("Needs info");
    expect(receiptStatusLabel("submitted")).toBe("Pending review");
    expect(receiptStatusLabel("approved")).toBe("Approved");
    expect(receiptStatusLabel("synced_xero")).toBe("Synced to Xero");
    expect(receiptStatusLabel("rejected")).toBe("Returned");
    expect(receiptStatusLabel("weird_status")).not.toContain("_");
  });
  it("labels payment methods", () => {
    expect(paymentMethodLabel("base_card")).toBe("Base bank card");
    expect(paymentMethodLabel("personal_reimbursement")).toBe("My own money (reimbursement)");
    expect(paymentMethodLabel(null)).toBe("Not chosen yet");
  });
});

describe("money", () => {
  it("formats and parses rand", () => {
    expect(formatRand(123456)).toBe("R1 234.56");
    expect(formatRand(-5000)).toBe("-R50.00");
    expect(centsFromRandInput("R 1 200,50")).toBe(120050);
    expect(centsFromRandInput("12.345")).toBeNull();
    expect(centsFromRandInput("abc")).toBeNull();
  });
});

describe("friendly errors", () => {
  it("never leaks raw server text and maps statuses", () => {
    expect(friendlyError(413, "upload")).toMatch(/20 MB/);
    expect(friendlyError(415, "upload")).toMatch(/PDF/);
    expect(friendlyError(403, "approve")).toMatch(/yourself/);
    expect(friendlyError(409, "coding")).toMatch(/synced to Xero/);
    expect(friendlyError(409, "xero")).toMatch(/Xero isn't connected/);
    expect(friendlyError(503)).toMatch(/aren't switched on/);
    expect(friendlyError(500)).not.toMatch(/constraint/i);
  });

  it("maps a failed request to a friendly message and keeps status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Request violated a data constraint." }), { status: 400 })));
    const res = await fetchFunnel("submitted");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(400);
      expect(res.message).not.toContain("constraint");
    }
  });

  it("handles network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const res = await fetchFunnel("submitted");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(0);
  });

  it("sends the 403 self-approval body through", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "You cannot approve a receipt you submitted", receiptIds: ["a"] }), { status: 403 })));
    const res = await batchApprove({ receiptIds: ["a"], syncToXero: false });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/yourself/);
  });
});

describe("upload", () => {
  it("posts multipart with a file part", async () => {
    const spy = vi.fn(async () => new Response(JSON.stringify({ storagePath: "d/u/x.jpg" }), { status: 201 }));
    vi.stubGlobal("fetch", spy);
    const file = new File(["abc"], "r.jpg", { type: "image/jpeg" });
    const res = await uploadReceiptFile("pw", file);
    expect(res.ok).toBe(true);
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/departments/pw/receipts/upload");
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get("file")).toBeTruthy();
  });

  it("rejects oversized or unsupported files before upload", () => {
    expect(checkUploadFile({ size: 21 * 1024 * 1024, type: "image/jpeg", name: "a.jpg" })).toMatch(/20 MB/);
    expect(checkUploadFile({ size: 10, type: "text/plain", name: "a.txt" })).toMatch(/isn't supported/);
    expect(checkUploadFile({ size: 10, type: "application/pdf", name: "a.pdf" })).toBeNull();
    expect(checkUploadFile({ size: 10, type: "", name: "a.HEIC" })).toBeNull();
  });
});

describe("splits", () => {
  it("validates remaining allocation against the total", () => {
    expect(splitRemainingCents(10000, [{ amountCents: 4000 }, { amountCents: 3000 }])).toBe(3000);
    expect(validateSplits(10000, [])).toBeNull();
    expect(validateSplits(10000, [{ amountCents: 10000 }])).toMatch(/at least two/);
    expect(validateSplits(10000, [{ amountCents: 4000 }, { amountCents: 6000 }])).toBeNull();
    expect(validateSplits(10000, [{ amountCents: 4000 }, { amountCents: 3000 }])).toMatch(/still to allocate/);
    expect(validateSplits(10000, [{ amountCents: 7000 }, { amountCents: 6000 }])).toMatch(/more than the receipt total/);
    expect(validateSplits(10000, [{ amountCents: 0 }, { amountCents: 10000 }])).toMatch(/above R0/);
  });
});

describe("budget helpers", () => {
  it("computes progress and over-budget", () => {
    expect(lineProgress({ plannedCents: 10000, approvedCents: 2500, pendingCents: 2500 })).toEqual({ approvedPct: 25, pendingPct: 25, over: false });
    const over = lineProgress({ plannedCents: 10000, approvedCents: 8000, pendingCents: 5000 });
    expect(over.over).toBe(true);
    expect(over.approvedPct + over.pendingPct).toBeLessThanOrEqual(100);
  });

  it("describes budget impact", () => {
    expect(budgetImpactCopy(null, 100)).toMatch(/Unbudgeted/);
    expect(
      budgetImpactCopy({ budgetLineId: "l", linePlannedCents: 500000, lineApprovedCents: 100000, linePendingCents: 20000, projectedCents: 165000, wouldExceedBudget: false }, 45000)
    ).toBe("R1 200.00 / R5 000.00 used → R1 650.00 after this receipt");
  });

  it("lists active lines from open budgets only", () => {
    const line = (id: string, isActive: boolean) => ({ id, isActive }) as never;
    const budgets = [
      { name: "A", status: "active", lines: [line("1", true), line("2", false)] },
      { name: "B", status: "closed", lines: [line("3", true)] },
    ] as never;
    expect(activeBudgetLines(budgets).map((l) => l.id)).toEqual(["1"]);
  });
});

describe("self-approval guard", () => {
  it("finds selected receipts submitted by the viewer", () => {
    const rs = [
      { id: "a", submittedBy: "me" },
      { id: "b", submittedBy: "other" },
    ];
    expect(ownReceiptIds(rs, "me", ["a", "b"])).toEqual(["a"]);
    expect(ownReceiptIds(rs, "me", ["b"])).toEqual([]);
  });
});

describe("needs_info completion", () => {
  it("PATCHes /api/departments/[slug]/receipts/[id] with the completion fields", async () => {
    const { completeDepartmentReceipt } = await import("./base-receipts-client");
    const spy = vi.fn(async () => new Response(JSON.stringify({ receipt: {}, potentialDuplicate: null }), { status: 200 }));
    vi.stubGlobal("fetch", spy);
    await completeDepartmentReceipt("pw", "r1", {
      amountCents: 45000,
      merchant: "Woolworths",
      receiptDate: "2026-12-20",
      budgetLineId: null,
      paymentMethod: "cash",
      paymentCardId: null,
      purchaseKind: "Hospitality",
      notes: null,
      status: "submitted",
    });
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/departments/pw/receipts/r1");
    expect(init.method).toBe("PATCH");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ amountCents: 45000, merchant: "Woolworths", paymentMethod: "cash", status: "submitted" });
    expect(body).not.toHaveProperty("submit");
  });
});
