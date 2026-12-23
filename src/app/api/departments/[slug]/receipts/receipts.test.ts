import { describe, expect, it, vi } from "vitest";
import { isSafeStoragePath, maybeCreateXeroReceiptDraft, summarizeReceipts, validateCreateReceiptPayload, type DepartmentReceiptRow } from "./_lib";

const sample: DepartmentReceiptRow = {
  id: "r1", department_id: "d1", submitted_by: "u1", amount_cents: 12500, merchant: "Coffee", receipt_date: "2026-12-23",
  storage_path: "receipts/pw/coffee.jpg", category: "Hospitality", status: "submitted", xero_ref: null,
};

describe("department receipts validation", () => {
  it("accepts camelCase and snake_case payloads", () => {
    const camel = validateCreateReceiptPayload({ amountCents: 14550, merchant: " Checkers ", receiptDate: "2026-12-23", storagePath: "receipts/pw/rec-001.jpg", category: "Hospitality" });
    expect(camel.ok && camel.data.merchant).toBe("Checkers");
    expect(validateCreateReceiptPayload({ amount_cents: 5000, merchant: "Builders", receipt_date: "2026-12-20", storage_path: "receipts/ops/b.pdf", category: "Maintenance" }).ok).toBe(true);
  });

  it("rejects bad amounts, impossible dates and unsafe paths", () => {
    const base = { merchant: "Shop", receiptDate: "2026-12-23", storagePath: "receipts/a.jpg", category: "Supplies" };
    expect(validateCreateReceiptPayload({ ...base, amountCents: -100 }).ok).toBe(false);
    expect(validateCreateReceiptPayload({ ...base, amountCents: 10.5 }).ok).toBe(false);
    expect(validateCreateReceiptPayload({ ...base, amountCents: 1000, receiptDate: "2026-02-30" }).ok).toBe(false);
    expect(isSafeStoragePath("../etc/passwd")).toBe(false);
    expect(isSafeStoragePath("/leading/slash.jpg")).toBe(false);
    expect(isSafeStoragePath("https://evil.example/x.jpg")).toBe(false);
    expect(isSafeStoragePath("receipts/dept/2026/ok_1.png")).toBe(true);
    const b = { amountCents: 100, merchant: "Shop", receiptDate: "2026-12-23", storagePath: "receipts/a.jpg" };
    expect(validateCreateReceiptPayload({ ...b, category: "c".repeat(64) }).ok).toBe(true);
    expect(validateCreateReceiptPayload({ ...b, category: "c".repeat(65) }).ok).toBe(false);
  });

  it("summarizes by status", () => {
    expect(summarizeReceipts([sample, { ...sample, id: "r2", amount_cents: 25000, status: "approved" }])).toEqual({
      totalCount: 2, totalAmountCents: 37500, byStatus: { submitted: 1, approved: 1, synced_xero: 0, rejected: 0 },
    });
  });
});

describe("optional Xero draft hook", () => {
  it("never calls Xero unless requested, enabled and wired", async () => {
    const creator = vi.fn(async () => ({ ok: true as const, xeroRef: "X-1" }));
    const args = { receipt: sample, departmentSlug: "pw", departmentName: "P&W", note: null, creator };
    expect((await maybeCreateXeroReceiptDraft({ ...args, syncToXero: false, env: { DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED: "true" } })).skipped).toBe("not_requested");
    expect((await maybeCreateXeroReceiptDraft({ ...args, syncToXero: true, env: {} })).skipped).toBe("feature_disabled");
    expect((await maybeCreateXeroReceiptDraft({ ...args, creator: undefined, syncToXero: true, env: { DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED: "true" } })).skipped).toBe("xero_not_configured");
    expect(creator).not.toHaveBeenCalled();
  });

  it("syncs when opted in, enabled and configured", async () => {
    const creator = vi.fn(async () => ({ ok: true as const, xeroRef: "DRAFT-99" }));
    expect(await maybeCreateXeroReceiptDraft({ receipt: sample, departmentSlug: "pw", departmentName: "P&W", syncToXero: true, note: null, env: { DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED: "true" }, creator }))
      .toEqual({ attempted: true, synced: true, xeroRef: "DRAFT-99" });
  });
});
