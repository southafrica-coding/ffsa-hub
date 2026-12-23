import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_RECEIPT_CATEGORY_LENGTH,
  PRAYER_BURN_STATUSES,
  allowedNextFunnelStages,
  canDecideReceipt,
  canEditBurnSlotNotes,
  canEvaluateCandidate,
  canReviewReceiptsFromAccess,
  getPcoFallbackCopy,
  isPrayerBurnStatus,
  isValidBurnSlotMinutes,
  mapWave4HttpError,
  normalizeBurnStatus,
  normalizeReceiptDto,
  normalizeReceiptSummary,
  resolveScheduleEvaluatorId,
  validateCreateBurnInput,
  validateReceiptFormInput,
} from "./wave4-types";
import {
  claimOrReleaseBurnSlot,
  createPrayerBurn,
  decideDepartmentReceipt,
  fetchDepartmentReceipts,
  transitionEvaluationCandidate,
  fetchPrayerBurns,
} from "./wave4-api";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Wave 4 Prayer Burn v2 rules", () => {
  it("uses 'live' instead of 'active' as the valid burn status", () => {
    expect(PRAYER_BURN_STATUSES).toEqual(["draft", "open", "live", "completed", "cancelled"]);
    expect(isPrayerBurnStatus("live")).toBe(true);
    expect(isPrayerBurnStatus("active")).toBe(false);
    expect(normalizeBurnStatus("active")).toBe("live");
    expect(normalizeBurnStatus("live")).toBe("live");
  });

  it("requires slotMinutes to be a multiple of 15 between 15 and 360", () => {
    expect(isValidBurnSlotMinutes(15)).toBe(true);
    expect(isValidBurnSlotMinutes(30)).toBe(true);
    expect(isValidBurnSlotMinutes(45)).toBe(true);
    expect(isValidBurnSlotMinutes(60)).toBe(true);
    expect(isValidBurnSlotMinutes(90)).toBe(true);
    expect(isValidBurnSlotMinutes(360)).toBe(true);

    expect(isValidBurnSlotMinutes(10)).toBe(false);
    expect(isValidBurnSlotMinutes(20)).toBe(false);
    expect(isValidBurnSlotMinutes(50)).toBe(false);
    expect(isValidBurnSlotMinutes(375)).toBe(false);
    expect(isValidBurnSlotMinutes(0)).toBe(false);

    const invalid = validateCreateBurnInput({
      title: "Easter Burn",
      startsAt: "2026-12-25T08:00:00Z",
      endsAt: "2026-12-25T16:00:00Z",
      slotMinutes: 20,
      status: "live",
    });
    expect(invalid.ok).toBe(false);
  });

  it("restricts slot notes editing to managers only", () => {
    expect(canEditBurnSlotNotes(false)).toBe(false);
    expect(canEditBurnSlotNotes(true)).toBe(true);
  });

  it("sends 'live' status and 1-tap claim payload to the Prayer Burn API", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          burn: { id: "b1", title: "Night Watch", startsAt: "2026-12-25T00:00:00Z", endsAt: "2026-12-25T06:00:00Z", slotMinutes: 60, status: "live", createdAt: null },
          slots: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          slot: {
            id: "s1",
            burnId: "b1",
            startsAt: "2026-12-25T00:00:00Z",
            endsAt: "2026-12-25T01:00:00Z",
            worshipLeaderId: "u1",
            worshipLeaderName: "Avery Mokoena",
            intercessorId: null,
            intercessorName: null,
            notes: null,
          },
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const created = await createPrayerBurn({
      title: "Night Watch",
      startsAt: "2026-12-25T00:00:00Z",
      endsAt: "2026-12-25T06:00:00Z",
      slotMinutes: 60,
      status: "live",
    });
    expect(created.ok).toBe(true);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      status: "live",
      slotMinutes: 60,
    });

    const claimed = await claimOrReleaseBurnSlot("b1", "s1", { role: "worship_leader", action: "claim" });
    expect(claimed.ok).toBe(true);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/prayer-room/burns/b1/slots/s1/claim");
  });
});

describe("Wave 4 Evaluations Funnel v2 rules", () => {
  it("disables self-evaluation when applicantId === viewerId", () => {
    expect(canEvaluateCandidate({ applicantId: "user-1" }, "user-1", true)).toBe(false);
    expect(canEvaluateCandidate({ applicantId: "user-2" }, "user-1", true)).toBe(true);
    expect(canEvaluateCandidate({ applicantId: "user-2" }, "user-1", false)).toBe(false);

    expect(allowedNextFunnelStages("evaluated", true, false)).toEqual([]);
    expect(allowedNextFunnelStages("evaluated", false, true)).toEqual(["signed_off", "coaching"]);
  });
});

describe("Wave 4 PCO Schedule v2 rules", () => {
  it("returns calm plain-English fallback copy when unconfigured or unavailable", () => {
    const unconfigured = getPcoFallbackCopy("not_configured");
    expect(unconfigured.title).toContain("Planning Center");
    expect(unconfigured.description).not.toMatch(/env|500|stack/i);

    const unavailable = getPcoFallbackCopy("unavailable");
    expect(unavailable.title).toContain("temporarily unavailable");
  });
});

describe("Wave 4 Base Receipts v2 rules", () => {
  it("enforces category <= 64 chars and validates receipt form input", () => {
    expect(MAX_RECEIPT_CATEGORY_LENGTH).toBe(64);
    const ok64 = validateReceiptFormInput({
      amountRand: "185.50",
      merchant: "Builders Warehouse",
      receiptDate: "2026-12-20",
      category: "a".repeat(64),
      storagePath: "receipts/worship/2026-12-20.jpg",
    });
    expect(ok64.ok).toBe(true);
    if (ok64.ok) expect(ok64.payload.amountCents).toBe(18550);

    const fail65 = validateReceiptFormInput({
      amountRand: "185.50",
      merchant: "Builders Warehouse",
      receiptDate: "2026-12-20",
      category: "a".repeat(65),
      storagePath: "receipts/worship/2026-12-20.jpg",
    });
    expect(fail65.ok).toBe(false);
  });

  it("gates canReview strictly to canEditBudget and blocks self-approval", () => {
    expect(canReviewReceiptsFromAccess({ canEditBudget: false })).toBe(false);
    expect(canReviewReceiptsFromAccess({ canEditBudget: true })).toBe(true);

    // Submitter cannot approve own receipt even when canReview is true
    expect(canDecideReceipt({ submittedBy: "u-lead", status: "submitted" }, "u-lead", true)).toBe(false);
    // Another budget leader can review submitted receipt
    expect(canDecideReceipt({ submittedBy: "u-member", status: "submitted" }, "u-lead", true)).toBe(true);
    // Already decided receipts cannot be decided again
    expect(canDecideReceipt({ submittedBy: "u-member", status: "approved" }, "u-lead", true)).toBe(false);
  });

  it("normalizes snake_case and camelCase reviewer and Xero metadata", () => {
    const dto = normalizeReceiptDto({
      id: "r1",
      department_id: "d1",
      submitted_by: "u1",
      submitted_by_name: "Thabo Ndlovu",
      amount_cents: 45000,
      merchant: "Checkers",
      receipt_date: "2026-12-18",
      storage_path: "receipts/ops/checkers.pdf",
      category: "Hospitality",
      status: "synced_xero",
      reviewed_by: "u2",
      reviewed_by_name: "Lebo Dlamini",
      reviewed_at: "2026-12-19T10:15:00Z",
      decision_note: "Approved for team lunch",
      xero_synced_at: "2026-12-19T10:16:00Z",
      xero_ref: "XERO-901",
    });
    expect(dto.reviewedBy).toBe("u2");
    expect(dto.reviewedByName).toBe("Lebo Dlamini");
    expect(dto.reviewedAt).toBe("2026-12-19T10:15:00Z");
    expect(dto.decisionNote).toBe("Approved for team lunch");
    expect(dto.xeroSyncedAt).toBe("2026-12-19T10:16:00Z");
    expect(dto.xeroRef).toBe("XERO-901");
  });

  it("maps 503 to a calm pre-migration state for receipts and burns", async () => {
    const err = mapWave4HttpError(503, "receipts");
    expect(err.isPreMigration).toBe(true);
    expect(err.message).toContain("aren't set up yet");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    const res = await fetchDepartmentReceipts("prayer-room");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.isPreMigration).toBe(true);

    const burnRes = await fetchPrayerBurns();
    expect(burnRes.ok).toBe(false);
    if (!burnRes.ok) expect(burnRes.error.isPreMigration).toBe(true);
  });

  it("sends receipt decisions with PATCH, matching #903 (POST would return 405)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        receipt: {
          id: "r1",
          department_id: "d1",
          submitted_by: "u1",
          amount_cents: 12000,
          merchant: "Takealot",
          receipt_date: "2026-12-20",
          storage_path: "receipts/media/r1.jpg",
          category: "Equipment",
          status: "approved",
          reviewed_by: "u2",
          reviewed_at: "2026-12-21T09:00:00Z",
          decision_note: "Looks good",
        },
        decision: { action: "approve", decidedBy: "u2", decidedAt: "2026-12-21T09:00:00Z", note: "Looks good" },
        xero: { attempted: false, synced: false, xeroRef: null },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await decideDepartmentReceipt("media", "r1", { decision: "approve", note: "Looks good", syncToXero: false });
    expect(res.ok).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/departments/media/receipts/r1/decision");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PATCH");
    if (res.ok) {
      expect(res.data.receipt.reviewedBy).toBe("u2");
      expect(res.data.receipt.decisionNote).toBe("Looks good");
    }
  });
});

describe("PR #907 review fixes", () => {
  it("M1: reject also uses PATCH", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        receipt: { id: "r2", submitted_by: "u1", status: "rejected" },
        decision: { action: "reject", decidedBy: "u2", decidedAt: "2026-12-21T09:00:00Z", note: null },
        xero: { attempted: false, synced: false, xeroRef: null },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await decideDepartmentReceipt("media", "r2", { decision: "reject" });
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PATCH");
  });

  it("M2: maps #903's exact summary.byStatus shape to flat tile counts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          department: { id: "d1", slug: "prayer-worship", name: "Prayer & Worship" },
          canReview: true,
          receipts: [
            { id: "a", submitted_by: "u1", amount_cents: 1000, status: "submitted" },
            { id: "b", submitted_by: "u2", amount_cents: 2000, status: "submitted" },
            { id: "c", submitted_by: "u3", amount_cents: 3000, status: "approved" },
            { id: "d", submitted_by: "u4", amount_cents: 4000, status: "synced_xero" },
            { id: "e", submitted_by: "u5", amount_cents: 5000, status: "rejected" },
          ],
          summary: { totalCount: 5, totalAmountCents: 15000, byStatus: { submitted: 2, approved: 1, synced_xero: 1, rejected: 1 } },
        }),
      })
    );
    const res = await fetchDepartmentReceipts("prayer-worship");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.summary).toEqual({
        totalCount: 5,
        totalAmountCents: 15000,
        submittedCount: 2,
        approvedCount: 1,
        syncedXeroCount: 1,
        rejectedCount: 1,
      });
      for (const v of Object.values(res.data.summary)) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it("M2: falls back to counting receipts when summary.byStatus is missing", () => {
    const receipts = [
      { amountCents: 100, status: "submitted" as const },
      { amountCents: 200, status: "rejected" as const },
    ];
    expect(normalizeReceiptSummary(undefined, receipts)).toMatchObject({ submittedCount: 1, rejectedCount: 1, totalAmountCents: 300 });
    expect(normalizeReceiptSummary({ totalCount: 2 }, receipts)).toMatchObject({ submittedCount: 1, rejectedCount: 1 });
  });

  it("M3: sends evaluatorId in the PATCH body when scheduling", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ candidate: { id: "c1", stage: "scheduled" } }) });
    vi.stubGlobal("fetch", fetchMock);
    const res = await transitionEvaluationCandidate("c1", { stage: "scheduled", evaluatorId: "eval-7" });
    expect(res.ok).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/prayer-room/evaluations/funnel/c1");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PATCH");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ stage: "scheduled", evaluatorId: "eval-7" });
  });

  it("M3: resolves the default scheduling evaluator without picking the applicant", () => {
    expect(resolveScheduleEvaluatorId({ chosen: "e1", currentEvaluatorId: "e2", viewerId: "v", applicantId: "a" })).toBe("e1");
    expect(resolveScheduleEvaluatorId({ currentEvaluatorId: "e2", viewerId: "v", applicantId: "a" })).toBe("e2");
    expect(resolveScheduleEvaluatorId({ viewerId: "v", applicantId: "a" })).toBe("v");
    expect(resolveScheduleEvaluatorId({ viewerId: "a", applicantId: "a" })).toBeNull();
  });
});
