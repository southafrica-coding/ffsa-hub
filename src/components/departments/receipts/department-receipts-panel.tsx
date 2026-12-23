"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEPARTMENT_RECEIPT_STATUSES,
  MAX_RECEIPT_CATEGORY_LENGTH,
  MAX_RECEIPT_MERCHANT_LENGTH,
  RECEIPT_CATEGORY_SUGGESTIONS,
  canDecideReceipt,
  formatRandFromCents,
  computeReceiptSummary,
  isOwnReceipt,
  normalizeReceiptSummary,
  receiptStatusLabel,
  validateReceiptFormInput,
  type DepartmentReceiptDto,
  type DepartmentReceiptStatus,
  type DepartmentReceiptSummaryDto,
  type DepartmentReceiptSummaryResponse,
  MAX_RECEIPT_NOTE_LENGTH,
} from "@/lib/prayer-worship/wave4-types";
import {
  decideDepartmentReceipt,
  fetchDepartmentReceipts,
  submitDepartmentReceipt,
} from "@/lib/prayer-worship/wave4-api";

interface DepartmentReceiptsPanelProps {
  slug: string;
  departmentName: string;
  viewerId: string;
  /** Strictly gated to canEditBudget on the server. */
  canEditBudget: boolean;
  /** Optional initial state for tests or SSR hydration. */
  initialReceipts?: DepartmentReceiptDto[];
  initialSummary?: DepartmentReceiptSummaryDto | DepartmentReceiptSummaryResponse;
  initialCanReview?: boolean;
  initialPreMigration?: boolean;
}

function receiptBadgeClass(status: DepartmentReceiptStatus): string {
  switch (status) {
    case "submitted":
      return "border-amber-700/30 bg-amber-50 text-amber-900";
    case "approved":
      return "border-emerald-700/30 bg-emerald-50 text-emerald-900";
    case "synced_xero":
      return "border-sky-700/30 bg-sky-50 text-sky-900";
    case "rejected":
      return "border-rose-700/30 bg-rose-50 text-rose-900";
  }
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

const computeSummary = computeReceiptSummary;

export default function DepartmentReceiptsPanel({
  slug,
  departmentName,
  viewerId,
  canEditBudget,
  initialReceipts,
  initialSummary,
  initialCanReview,
  initialPreMigration = false,
}: DepartmentReceiptsPanelProps) {
  const [receipts, setReceipts] = useState<DepartmentReceiptDto[]>(initialReceipts ?? []);
  const [summary, setSummary] = useState<DepartmentReceiptSummaryDto>(
    normalizeReceiptSummary(initialSummary, initialReceipts ?? [])
  );
  // v2 guard: canReview is always gated to canEditBudget.
  const [apiCanReview, setApiCanReview] = useState<boolean>(initialCanReview ?? canEditBudget);
  const canReview = canEditBudget && apiCanReview;

  const [loading, setLoading] = useState<boolean>(initialReceipts === undefined && !initialPreMigration);
  const [preMigration, setPreMigration] = useState<boolean>(initialPreMigration);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<DepartmentReceiptStatus | "all">("all");
  const [mineOnly, setMineOnly] = useState<boolean>(false);

  // Submission form state
  const [amountRand, setAmountRand] = useState("");
  const [merchant, setMerchant] = useState("");
  const [receiptDate, setReceiptDate] = useState(todayIsoDate);
  const [category, setCategory] = useState("");
  const [storagePath, setStoragePath] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Review state
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [syncXeroFlags, setSyncXeroFlags] = useState<Record<string, boolean>>({});
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const loadReceipts = useCallback(async () => {
    setLoading(true);
    setError(null);
    setPreMigration(false);
    const res = await fetchDepartmentReceipts(slug);
    setLoading(false);
    if (!res.ok) {
      setError(res.error.message);
      setPreMigration(res.error.isPreMigration);
      return;
    }
    setApiCanReview(Boolean(res.data.canReview));
    setReceipts(res.data.receipts);
    setSummary(normalizeReceiptSummary(res.data.summary, res.data.receipts));
  }, [slug]);

  useEffect(() => {
    if (initialReceipts === undefined && !initialPreMigration) {
      void loadReceipts();
    }
  }, [initialPreMigration, initialReceipts, loadReceipts]);

  const handleSubmitReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const check = validateReceiptFormInput({
      amountRand,
      merchant,
      receiptDate,
      category,
      storagePath,
    });
    if (!check.ok) {
      setFormError(check.error);
      return;
    }

    setSubmitting(true);
    const res = await submitDepartmentReceipt(slug, check.payload);
    setSubmitting(false);
    if (!res.ok) {
      if (res.error.isPreMigration) {
        setPreMigration(true);
        setError(res.error.message);
      } else {
        setFormError(res.error.message);
      }
      return;
    }

    const updated = [res.data.receipt, ...receipts];
    setReceipts(updated);
    setSummary(computeSummary(updated));
    setAmountRand("");
    setMerchant("");
    setCategory("");
    setStoragePath("");
    setNotice(`Submitted receipt for ${res.data.receipt.merchant} (${formatRandFromCents(res.data.receipt.amountCents)}).`);
  };

  const handleDecision = async (receipt: DepartmentReceiptDto, decision: "approve" | "reject") => {
    if (!canDecideReceipt(receipt, viewerId, canReview)) return;
    setDecidingId(receipt.id);
    setError(null);
    setNotice(null);

    const note = decisionNotes[receipt.id]?.trim() || undefined;
    const syncToXero = decision === "approve" ? syncXeroFlags[receipt.id] ?? false : false;
    const res = await decideDepartmentReceipt(slug, receipt.id, { decision, note, syncToXero });
    setDecidingId(null);

    if (!res.ok) {
      setError(res.error.message);
      if (res.error.status === 409) void loadReceipts();
      return;
    }

    const updated = receipts.map((r) => (r.id === receipt.id ? res.data.receipt : r));
    setReceipts(updated);
    setSummary(computeSummary(updated));
    setNotice(
      decision === "approve"
        ? res.data.xero.synced
          ? `Approved ${receipt.merchant} and synced draft bill to Xero.`
          : `Approved ${receipt.merchant}.`
        : `Marked ${receipt.merchant} as rejected.`
    );
  };

  const filteredReceipts = useMemo(() => {
    return receipts.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (mineOnly && r.submittedBy !== viewerId) return false;
      return true;
    });
  }, [receipts, statusFilter, mineOnly, viewerId]);

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="h-20 animate-pulse border border-border bg-bone" />
          <div className="h-20 animate-pulse border border-border bg-bone" />
          <div className="h-20 animate-pulse border border-border bg-bone" />
          <div className="h-20 animate-pulse border border-border bg-bone" />
        </div>
        <div className="h-56 animate-pulse border border-border bg-bone" />
      </div>
    );
  }

  if (preMigration) {
    return (
      <section className="border border-border bg-bone p-5">
        <h2 className="text-base font-semibold text-ink">Department receipts aren&apos;t set up yet</h2>
        <p className="mt-1.5 max-w-prose text-sm text-[color:var(--text-secondary)]">
          {error ??
            "Once the receipts database update is applied, you'll be able to submit receipts and review expenses for this department here."}
        </p>
      </section>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="border-b border-border pb-4">
        <h2 className="text-lg font-semibold text-ink">{departmentName} Receipts</h2>
        <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
          Submit ministry purchase receipts for reimbursement or budget tracking. Budget leaders review receipts before they sync to Xero.
        </p>
      </div>

      {error ? (
        <div role="alert" className="border border-rose-700/30 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="border border-emerald-700/30 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="border border-border bg-white p-3.5">
          <p className="text-xs text-[color:var(--text-secondary)]">Total submitted</p>
          <p className="mt-0.5 text-lg font-semibold text-ink">{formatRandFromCents(summary.totalAmountCents)}</p>
        </div>
        <div className="border border-border bg-white p-3.5">
          <p className="text-xs text-[color:var(--text-secondary)]">Needs review</p>
          <p className="mt-0.5 text-lg font-semibold text-ink">{summary.submittedCount}</p>
        </div>
        <div className="border border-border bg-white p-3.5">
          <p className="text-xs text-[color:var(--text-secondary)]">Approved / Xero</p>
          <p className="mt-0.5 text-lg font-semibold text-ink">{summary.approvedCount + summary.syncedXeroCount}</p>
        </div>
        <div className="border border-border bg-white p-3.5">
          <p className="text-xs text-[color:var(--text-secondary)]">Rejected</p>
          <p className="mt-0.5 text-lg font-semibold text-ink">{summary.rejectedCount}</p>
        </div>
      </div>

      <section className="border border-border bg-bone p-4 sm:p-5">
        <h3 className="text-base font-semibold text-ink">Submit a receipt</h3>
        <p className="mt-0.5 text-sm text-[color:var(--text-secondary)]">
          Enter the receipt total, vendor, date, and budget category. Keep categories concise (up to {MAX_RECEIPT_CATEGORY_LENGTH} characters).
        </p>

        {formError ? (
          <p role="alert" className="mt-3 border border-rose-700/30 bg-rose-50 px-3 py-2 text-sm text-rose-900">
            {formError}
          </p>
        ) : null}

        <form onSubmit={handleSubmitReceipt} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">Amount (ZAR)</span>
              <input
                type="text"
                inputMode="decimal"
                required
                value={amountRand}
                onChange={(e) => setAmountRand(e.target.value)}
                placeholder="e.g. 245.50"
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">Receipt date</span>
              <input
                type="date"
                required
                value={receiptDate}
                onChange={(e) => setReceiptDate(e.target.value)}
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              />
            </label>

            <label className="block sm:col-span-2">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">Vendor / shop</span>
              <input
                type="text"
                required
                maxLength={MAX_RECEIPT_MERCHANT_LENGTH}
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="e.g. Builders Warehouse, Woolworths, Takealot"
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              />
            </label>

            <div className="sm:col-span-2">
              <label className="block">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.08em] text-ink">Category</span>
                  <span className="font-mono text-xs text-[color:var(--text-secondary)]">
                    {category.length}/{MAX_RECEIPT_CATEGORY_LENGTH}
                  </span>
                </div>
                <input
                  type="text"
                  required
                  maxLength={MAX_RECEIPT_CATEGORY_LENGTH}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="e.g. Equipment, Hospitality, Supplies"
                  className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
                />
              </label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {RECEIPT_CATEGORY_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setCategory(suggestion)}
                    className="inline-flex min-h-11 items-center border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-bone"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>

            <label className="block sm:col-span-2">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                Receipt file path
              </span>
              <input
                type="text"
                required
                value={storagePath}
                onChange={(e) => setStoragePath(e.target.value)}
                placeholder={`receipts/${slug}/2026-12-receipt.jpg`}
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              />
              <span className="mt-1 block text-xs text-[color:var(--text-secondary)]">
                Relative path in Hub storage (no full URLs or leading slash).
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-11 items-center justify-center border border-ink bg-ink px-5 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-white hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit receipt"}
          </button>
        </form>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter receipts by status">
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className={`min-h-11 border px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] ${
                statusFilter === "all" ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:bg-bone"
              }`}
            >
              All ({receipts.length})
            </button>
            {DEPARTMENT_RECEIPT_STATUSES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-11 border px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] ${
                  statusFilter === st ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:bg-bone"
                }`}
              >
                {receiptStatusLabel(st)}
              </button>
            ))}
          </div>

          {canReview ? (
            <button
              type="button"
              onClick={() => setMineOnly((v) => !v)}
              aria-pressed={mineOnly}
              className={`min-h-11 border px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] ${
                mineOnly ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:bg-bone"
              }`}
            >
              {mineOnly ? "Showing my receipts" : "My receipts only"}
            </button>
          ) : null}
        </div>

        {filteredReceipts.length === 0 ? (
          <div className="border border-border bg-bone p-5">
            <h3 className="text-base font-semibold text-ink">No receipts to show</h3>
            <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
              {receipts.length === 0
                ? "Submit your first department receipt using the form above."
                : "No receipts match the current filter."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredReceipts.map((receipt) => {
              const own = isOwnReceipt(receipt, viewerId);
              const canDecide = canDecideReceipt(receipt, viewerId, canReview);
              const busy = decidingId === receipt.id;

              return (
                <article key={receipt.id} className="min-w-0 border border-border bg-white p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-ink">{receipt.merchant}</h3>
                        <span
                          className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium ${receiptBadgeClass(
                            receipt.status
                          )}`}
                        >
                          {receiptStatusLabel(receipt.status)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
                        {receipt.receiptDate} · {receipt.category}
                        {receipt.submittedByName ? ` · Submitted by ${receipt.submittedByName}` : ""}
                      </p>
                    </div>
                    <p className="shrink-0 font-mono text-base font-semibold text-ink">
                      {formatRandFromCents(receipt.amountCents)}
                    </p>
                  </div>

                  <p className="mt-2 break-all font-mono text-xs text-[color:var(--text-secondary)]">
                    File: {receipt.storagePath}
                  </p>

                  {receipt.reviewedBy || receipt.reviewedAt || receipt.decisionNote || receipt.xeroSyncedAt || receipt.xeroRef ? (
                    <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-border pt-3 text-xs sm:grid-cols-2">
                      {receipt.reviewedBy || receipt.reviewedByName ? (
                        <div>
                          <dt className="font-semibold uppercase tracking-[0.06em] text-[color:var(--text-secondary)]">
                            Reviewed by
                          </dt>
                          <dd className="mt-0.5 text-ink">{receipt.reviewedByName ?? receipt.reviewedBy}</dd>
                        </div>
                      ) : null}
                      {receipt.reviewedAt ? (
                        <div>
                          <dt className="font-semibold uppercase tracking-[0.06em] text-[color:var(--text-secondary)]">
                            Reviewed at
                          </dt>
                          <dd className="mt-0.5 text-ink">{formatDateTime(receipt.reviewedAt)}</dd>
                        </div>
                      ) : null}
                      {receipt.xeroSyncedAt || receipt.xeroRef ? (
                        <div>
                          <dt className="font-semibold uppercase tracking-[0.06em] text-[color:var(--text-secondary)]">
                            Xero sync
                          </dt>
                          <dd className="mt-0.5 text-ink">
                            {receipt.xeroSyncedAt ? formatDateTime(receipt.xeroSyncedAt) : "Synced"}
                            {receipt.xeroRef ? ` (${receipt.xeroRef})` : ""}
                          </dd>
                        </div>
                      ) : null}
                      {receipt.decisionNote ? (
                        <div className="sm:col-span-2">
                          <dt className="font-semibold uppercase tracking-[0.06em] text-[color:var(--text-secondary)]">
                            Decision note
                          </dt>
                          <dd className="mt-0.5 break-words text-ink">{receipt.decisionNote}</dd>
                        </div>
                      ) : null}
                    </dl>
                  ) : null}

                  {canReview && receipt.status === "submitted" && own ? (
                    <p className="mt-3 border border-border bg-bone px-3 py-2.5 text-xs text-[color:var(--text-secondary)]">
                      You submitted this receipt, so another budget leader needs to review and approve it.
                    </p>
                  ) : null}

                  {canDecide ? (
                    <div className="mt-4 space-y-3 border-t border-border pt-4">
                      <label className="block">
                        <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                          Review note (optional)
                        </span>
                        <input
                          type="text"
                          maxLength={MAX_RECEIPT_NOTE_LENGTH}
                          aria-describedby={`review-note-count-${receipt.id}`}
                          value={decisionNotes[receipt.id] ?? ""}
                          onChange={(e) =>
                            setDecisionNotes((prev) => ({ ...prev, [receipt.id]: e.target.value }))
                          }
                          placeholder="Add context for the submitter or finance team..."
                          className="mt-1 min-h-11 w-full border border-border bg-bone px-3 py-2 text-sm text-ink"
                        />
                        <span
                          id={`review-note-count-${receipt.id}`}
                          className="mt-1 block text-right font-mono text-xs text-[color:var(--text-secondary)]"
                        >
                          {(decisionNotes[receipt.id] ?? "").length}/{MAX_RECEIPT_NOTE_LENGTH}
                        </span>
                      </label>

                      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                        <input
                          type="checkbox"
                          checked={syncXeroFlags[receipt.id] ?? false}
                          onChange={(e) =>
                            setSyncXeroFlags((prev) => ({ ...prev, [receipt.id]: e.target.checked }))
                          }
                          className="h-5 w-5"
                        />
                        <span>Create draft bill in Xero on approval</span>
                      </label>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDecision(receipt, "approve")}
                          className="inline-flex min-h-11 items-center justify-center border border-emerald-800 bg-emerald-800 px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-white disabled:opacity-50"
                        >
                          {busy ? "Saving..." : "Approve receipt"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDecision(receipt, "reject")}
                          className="inline-flex min-h-11 items-center justify-center border border-rose-800 bg-white px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-rose-900 hover:bg-rose-50 disabled:opacity-50"
                        >
                          {busy ? "Saving..." : "Reject"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
