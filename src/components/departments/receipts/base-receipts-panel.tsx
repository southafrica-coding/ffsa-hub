"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  PURCHASE_KIND_SUGGESTIONS,
  activeBudgetLines,
  centsFromRandInput,
  checkUploadFile,
  decideDepartmentReceipt,
  fetchBudgets,
  fetchDepartmentReceipts,
  fetchPaymentCards,
  formatRand,
  paymentMethodLabel,
  randInputFromCents,
  submitDepartmentReceipt,
  uploadReceiptFile,
  type BudgetLineDto,
  type PaymentCardDto,
  type PaymentMethod,
  type ReceiptDto545,
  type UploadResponse,
} from "@/lib/finance/base-receipts-client";
import { BTN, BTN_PRIMARY, CARD, CardReconciliationNote, INPUT, LABEL, Notice, StatusPill, formatShortDate } from "./receipts-ui-shared";
import NeedsInfoCompletion from "./needs-info-completion";
import DepartmentReceiptPreviewToggle from "./department-receipt-preview-toggle";

export interface BaseReceiptsPanelProps {
  slug: string;
  departmentName: string;
  viewerId: string;
  canEditBudget: boolean;
  initialReceipts?: ReceiptDto545[];
  initialUpload?: UploadResponse | null;
  initialLines?: (BudgetLineDto & { budgetName: string })[];
  initialCards?: PaymentCardDto[];
  initialShowFinanceLink?: boolean;
  /** Start with these receipts' previews expanded (tests / previews). */
  initialPreviewOpenIds?: string[];
  /** Test/preview hook: preselect a payment method on the upload details step. */
  initialPaymentMethod?: PaymentMethod | "";
  /** Test/preview hook: start Needs info completion forms open. */
  initialNeedsInfoOpen?: boolean;
}

type Step = "pick" | "reading" | "details" | "done";

const today = () => new Date().toISOString().slice(0, 10);

export default function BaseReceiptsPanel({
  slug,
  departmentName,
  viewerId,
  canEditBudget,
  initialReceipts,
  initialUpload = null,
  initialLines,
  initialCards,
  initialPreviewOpenIds,
  initialPaymentMethod = "",
  initialNeedsInfoOpen = false,
}: BaseReceiptsPanelProps) {
  const [receipts, setReceipts] = useState<ReceiptDto545[]>(initialReceipts ?? []);
  const [loading, setLoading] = useState(initialReceipts === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canReview, setCanReview] = useState(canEditBudget);

  const [lines, setLines] = useState<(BudgetLineDto & { budgetName: string })[]>(initialLines ?? []);
  const [cards, setCards] = useState<PaymentCardDto[]>(initialCards ?? []);

  const [step, setStep] = useState<Step>(initialUpload ? "details" : "pick");
  const [upload, setUpload] = useState<UploadResponse | null>(initialUpload);
  const [fileName, setFileName] = useState<string>(initialUpload ? "receipt-photo.jpg" : "");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [merchant, setMerchant] = useState(initialUpload?.ocr?.vendor ?? "");
  const [receiptDate, setReceiptDate] = useState(initialUpload?.ocr?.date ?? today());
  const [amount, setAmount] = useState(randInputFromCents(initialUpload?.ocr?.totalCents));
  const [tax, setTax] = useState(randInputFromCents(initialUpload?.ocr?.taxCents));
  const [budgetLineId, setBudgetLineId] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | "">(initialPaymentMethod);
  const [paymentCardId, setPaymentCardId] = useState<string>("");
  const [purchaseKind, setPurchaseKind] = useState(initialUpload?.ocr?.purchaseKind ?? "");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [duplicateAfterSubmit, setDuplicateAfterSubmit] = useState(false);

  const [filter, setFilter] = useState<string>("all");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetchDepartmentReceipts(slug);
    if (res.ok) {
      setReceipts(res.data.receipts ?? []);
      setCanReview(canEditBudget && res.data.canReview !== false);
      setLoadError(null);
    } else {
      setLoadError(res.message);
    }
    setLoading(false);
  }, [slug, canEditBudget]);

  useEffect(() => {
    if (initialReceipts === undefined) void load();
  }, [initialReceipts, load]);

  useEffect(() => {
    if (initialLines === undefined) {
      void fetchBudgets(slug).then((res) => {
        if (res.ok) setLines(activeBudgetLines(res.data.budgets ?? []));
      });
    }
    if (initialCards === undefined) {
      void fetchPaymentCards().then((res) => {
        if (res.ok) setCards((res.data.cards ?? []).filter((c) => c.isActive));
      });
    }
  }, [slug, initialLines, initialCards]);

  const resetForm = () => {
    setUpload(null);
    setFileName("");
    setMerchant("");
    setReceiptDate(today());
    setAmount("");
    setTax("");
    setBudgetLineId("");
    setPaymentMethod("");
    setPaymentCardId("");
    setPurchaseKind("");
    setNotes("");
    setFormError(null);
    setStep("pick");
    if (inputRef.current) inputRef.current.value = "";
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    const problem = checkUploadFile(file);
    if (problem) {
      setUploadError(problem);
      return;
    }
    setUploadError(null);
    setFileName(file.name);
    setStep("reading");
    const res = await uploadReceiptFile(slug, file);
    if (!res.ok) {
      setUploadError(res.message);
      setStep("pick");
      return;
    }
    const up = res.data;
    setUpload(up);
    setMerchant(up.ocr?.vendor ?? "");
    setReceiptDate(up.ocr?.date && /^\d{4}-\d{2}-\d{2}$/.test(up.ocr.date) ? up.ocr.date : today());
    setAmount(randInputFromCents(up.ocr?.totalCents));
    setTax(randInputFromCents(up.ocr?.taxCents));
    setPurchaseKind(up.ocr?.purchaseKind ?? "");
    setStep("details");
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void handleFile(e.dataTransfer.files?.[0]);
  };

  const handleSubmit = async () => {
    if (!upload) return;
    const amountCents = centsFromRandInput(amount);
    if (!merchant.trim()) return setFormError("Add the shop or vendor name.");
    if (amountCents === null || amountCents <= 0) return setFormError("Add the total amount on the receipt, in rand.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) return setFormError("Choose the date on the receipt.");
    if (!paymentMethod) return setFormError("Choose how this was paid.");
    if (paymentMethod === "base_card" && !paymentCardId) return setFormError("Choose which Base bank card was used.");
    setFormError(null);
    setSaving(true);
    const taxCents = centsFromRandInput(tax);
    const res = await submitDepartmentReceipt(slug, {
      amountCents,
      merchant: merchant.trim(),
      receiptDate,
      storagePath: upload.storagePath,
      category: purchaseKind.trim() || "General",
      budgetLineId: budgetLineId || null,
      paymentMethod,
      paymentCardId: paymentMethod === "base_card" ? paymentCardId : null,
      purchaseKind: purchaseKind.trim() || null,
      fileSha256: upload.fileSha256,
      ocr: upload.ocr,
      notes: [notes.trim(), taxCents !== null ? `Tax: ${formatRand(taxCents)}` : ""].filter(Boolean).join(" · ") || null,
      status: "submitted",
    });
    setSaving(false);
    if (!res.ok) {
      setFormError(res.message);
      return;
    }
    setDuplicateAfterSubmit(Boolean(res.data.potentialDuplicate));
    setDoneMessage("Thanks! Your receipt was sent to Finance for review.");
    setStep("done");
    void load();
  };

  const decide = async (receipt: ReceiptDto545, decision: "approve" | "reject") => {
    setDecidingId(receipt.id);
    setDecisionError(null);
    const res = await decideDepartmentReceipt(slug, receipt.id, { decision });
    setDecidingId(null);
    if (!res.ok) {
      setDecisionError(res.message);
      return;
    }
    void load();
  };

  const visible = useMemo(
    () => (filter === "all" ? receipts : receipts.filter((r) => r.status === filter)),
    [receipts, filter]
  );
  const needsInfoMine = receipts.filter((r) => r.status === "needs_info" && r.submittedBy === viewerId);

  const suggestion = upload?.xeroSuggestion ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-8">
      {/* ── Upload ─────────────────────────────────── */}
      <section aria-labelledby="add-receipt-heading" className={CARD}>
        <h2 id="add-receipt-heading" className="text-xl font-semibold tracking-tight text-ink">
          Add a receipt
        </h2>
        <p className="mt-1 text-sm text-ink/70">
          Take a photo or choose a PDF. We read the details for you, then you answer a few quick questions.
        </p>

        {step === "pick" || step === "reading" ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`mt-4 flex flex-col items-center gap-3 border border-dashed px-4 py-8 text-center ${
              dragging ? "border-ink bg-bone/30" : "border-ink/40 bg-bone/10"
            }`}
          >
            <input
              ref={inputRef}
              id="receipt-file"
              type="file"
              accept="image/*,application/pdf"
              className="sr-only"
              disabled={step === "reading"}
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
            {step === "reading" ? (
              <p className="text-sm text-ink" role="status">
                Reading {fileName || "your receipt"}…
              </p>
            ) : (
              <>
                <label htmlFor="receipt-file" className={`${BTN_PRIMARY} cursor-pointer`}>
                  Take photo or choose file
                </label>
                <p className="text-xs text-ink/60">Or drag a photo or PDF here. Up to 20 MB.</p>
              </>
            )}
            {uploadError ? <Notice tone="error">{uploadError}</Notice> : null}
          </div>
        ) : null}

        {step === "details" && upload ? (
          <div className="mt-4 flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border border-ink/15 bg-bone/10 px-3 py-2">
              <span className="min-w-0 break-all text-sm text-ink">Uploaded: {fileName || "receipt"}</span>
              <button type="button" className={BTN} onClick={resetForm}>
                Use a different file
              </button>
            </div>

            {upload.potentialDuplicateOfId ? (
              <Notice tone="warn">
                <strong>Possible duplicate.</strong>{" "}
                {upload.potentialDuplicateReason === "same_file"
                  ? "This looks like the same file as a receipt that was already uploaded."
                  : "A receipt with the same vendor and amount was uploaded around the same date."}{" "}
                You can still send it — Finance will check before approving.
              </Notice>
            ) : null}

            {upload.ocrStatus === "done" && upload.ocr ? (
              <Notice tone="info">We read these details from your receipt. Please check them and fix anything that&apos;s wrong.</Notice>
            ) : (
              <Notice tone="info">We couldn&apos;t read this receipt automatically. Please fill in the details below.</Notice>
            )}

            <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2">
              <legend className="sr-only">Receipt details</legend>
              <div className="min-w-0">
                <label htmlFor="rc-merchant" className={LABEL}>Vendor</label>
                <input id="rc-merchant" className={INPUT} value={merchant} onChange={(e) => setMerchant(e.target.value)} maxLength={120} />
              </div>
              <div className="min-w-0">
                <label htmlFor="rc-date" className={LABEL}>Date</label>
                <input id="rc-date" type="date" className={INPUT} value={receiptDate} onChange={(e) => setReceiptDate(e.target.value)} />
              </div>
              <div className="min-w-0">
                <label htmlFor="rc-amount" className={LABEL}>Total (R)</label>
                <input id="rc-amount" inputMode="decimal" className={INPUT} value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="min-w-0">
                <label htmlFor="rc-tax" className={LABEL}>Tax (R, optional)</label>
                <input id="rc-tax" inputMode="decimal" className={INPUT} value={tax} onChange={(e) => setTax(e.target.value)} />
              </div>
            </fieldset>

            <div className="grid min-w-0 gap-5 md:grid-cols-2">
              <div className="min-w-0">
                <span className={LABEL}>1 · Department</span>
                <div className="flex min-h-[44px] items-center border border-ink/20 bg-bone/20 px-3 text-base text-ink">{departmentName}</div>
              </div>

              <div className="min-w-0">
                <label htmlFor="rc-line" className={LABEL}>2 · Ministry budget line</label>
                <select id="rc-line" className={INPUT} value={budgetLineId} onChange={(e) => setBudgetLineId(e.target.value)}>
                  <option value="">Unbudgeted — tag to department</option>
                  {lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.budgetName} · {l.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <span className={LABEL} id="rc-pay-label">3 · Payment method</span>
                <div role="radiogroup" aria-labelledby="rc-pay-label" className="flex flex-col gap-2">
                  {(["base_card", "cash", "personal_reimbursement"] as PaymentMethod[]).map((m) => (
                    <label
                      key={m}
                      className={`flex min-h-[44px] cursor-pointer items-center gap-3 border px-3 py-2 text-sm ${
                        paymentMethod === m ? "border-ink bg-bone/30" : "border-ink/30 bg-white"
                      }`}
                    >
                      <input
                        type="radio"
                        name="payment-method"
                        className="h-6 w-6 shrink-0"
                        checked={paymentMethod === m}
                        onChange={() => setPaymentMethod(m)}
                      />
                      {paymentMethodLabel(m)}
                    </label>
                  ))}
                </div>
                {paymentMethod === "base_card" ? (
                  <div className="mt-2">
                    <label htmlFor="rc-card" className={LABEL}>Which card?</label>
                    <select id="rc-card" className={INPUT} value={paymentCardId} onChange={(e) => setPaymentCardId(e.target.value)}>
                      <option value="">Choose a card</option>
                      {cards.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                          {c.last4 ? ` ···· ${c.last4}` : ""}
                        </option>
                      ))}
                    </select>
                    {cards.length === 0 ? <p className="mt-1 text-xs text-ink/60">No Base cards are set up yet. Ask Finance to add one.</p> : null}
                    <CardReconciliationNote className="mt-2" />
                  </div>
                ) : null}
                {paymentMethod === "personal_reimbursement" ? (
                  <p className="mt-2 text-xs text-ink/70">Finance will pay you back once this receipt is approved.</p>
                ) : null}
              </div>

              <div className="min-w-0">
                <span className={LABEL}>4 · What was it for?</span>
                <div className="flex flex-wrap gap-2">
                  {PURCHASE_KIND_SUGGESTIONS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={purchaseKind === k}
                      onClick={() => setPurchaseKind(k)}
                      className={`inline-flex min-h-[44px] min-w-[44px] items-center border px-3 py-2 text-sm ${
                        purchaseKind === k ? "border-ink bg-ink text-white" : "border-ink/30 bg-white text-ink"
                      }`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
                <label htmlFor="rc-kind" className="sr-only">Purchase kind</label>
                <input
                  id="rc-kind"
                  className={`${INPUT} mt-2`}
                  placeholder="Or type something else"
                  maxLength={64}
                  value={purchaseKind}
                  onChange={(e) => setPurchaseKind(e.target.value)}
                />
              </div>
            </div>

            <div className="min-w-0">
              <label htmlFor="rc-notes" className={LABEL}>Note for Finance (optional)</label>
              <input id="rc-notes" className={INPUT} maxLength={400} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <div className="border border-ink/15 bg-bone/10 px-4 py-3 text-sm text-ink">
              <span className="font-semibold">Suggested Xero account: </span>
              {suggestion?.xeroAccountCode ? (
                <>
                  {suggestion.xeroAccountCode}
                  {suggestion.xeroTrackingOption ? ` · ${suggestion.xeroTrackingOption}` : ""}
                  <span className="text-ink/60"> — Finance can change this.</span>
                </>
              ) : (
                <span className="text-ink/70">Finance will choose the account when they review this receipt.</span>
              )}
            </div>

            {formError ? <Notice tone="error">{formError}</Notice> : null}

            <div className="flex flex-wrap gap-2">
              <button type="button" className={BTN_PRIMARY} disabled={saving} onClick={() => void handleSubmit()}>
                {saving ? "Sending…" : "Send to Finance"}
              </button>
              <button type="button" className={BTN} disabled={saving} onClick={resetForm}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {step === "done" ? (
          <div className="mt-4 flex flex-col gap-3">
            <Notice tone="success">{doneMessage}</Notice>
            {duplicateAfterSubmit ? (
              <Notice tone="warn">This may be a duplicate of an earlier receipt. Finance will check it before approving.</Notice>
            ) : null}
            <div>
              <button type="button" className={BTN_PRIMARY} onClick={resetForm}>
                Add another receipt
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {/* ── Needs info ─────────────────────────────── */}
      {needsInfoMine.length > 0 ? (
        <section aria-labelledby="needs-info-heading" className="border border-violet-700/30 bg-violet-50/60 p-4 md:p-5">
          <h2 id="needs-info-heading" className="text-lg font-semibold text-ink">
            Receipts that need your info ({needsInfoMine.length})
          </h2>
          <p className="mt-1 text-sm text-ink/75">
            These often come in from the #receipts Slack channel. Tap “Complete details”, check the vendor, amount and date, choose the
            budget line and how it was paid, then submit it to Finance.
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {needsInfoMine.map((r) => (
              <NeedsInfoCompletion
                key={r.id}
                slug={slug}
                receipt={r}
                departmentName={departmentName}
                lines={lines}
                cards={cards}
                onDone={() => void load()}
                previewOpen={initialPreviewOpenIds?.includes(r.id) ?? false}
                detailsOpen={initialNeedsInfoOpen}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {/* ── List ───────────────────────────────────── */}
      <section aria-labelledby="receipts-list-heading" className="min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="receipts-list-heading" className="text-xl font-semibold tracking-tight text-ink">
            Submitted receipts
          </h2>
          <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="Filter receipts">
            {[
              ["all", "All"],
              ["needs_info", "Needs info"],
              ["submitted", "Pending review"],
              ["approved", "Approved"],
              ["synced_xero", "Synced to Xero"],
              ["rejected", "Returned"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center border px-3 py-2 text-xs font-semibold ${
                  filter === key ? "border-ink bg-ink text-white" : "border-ink/30 bg-white text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {decisionError ? <div className="mt-3"><Notice tone="error">{decisionError}</Notice></div> : null}
        {loadError ? <div className="mt-3"><Notice tone="error">{loadError}</Notice></div> : null}

        {loading ? (
          <p className="mt-4 text-sm text-ink/60" role="status">Loading receipts…</p>
        ) : visible.length === 0 ? (
          <p className="mt-4 border border-ink/15 bg-white px-4 py-6 text-center text-sm text-ink/70">
            {filter === "all" ? "No receipts yet. Add your first one above." : "No receipts with this status."}
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {visible.map((r) => {
              const line = lines.find((l) => l.id === r.budgetLineId);
              const own = r.submittedBy === viewerId;
              return (
                <li key={r.id} className="border border-ink/20 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words text-base font-semibold text-ink">{r.merchant}</p>
                      <p className="mt-0.5 text-sm text-ink/70">
                        {formatShortDate(r.receiptDate)}
                        {r.submittedByName ? ` · ${r.submittedByName}` : ""}
                        {r.sourceChannel === "slack" ? " · from Slack" : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-base font-semibold text-ink">{formatRand(r.amountCents)}</span>
                      <StatusPill status={r.status} />
                    </div>
                  </div>
                  <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm text-ink/80 sm:grid-cols-3">
                    <div className="min-w-0"><dt className="inline text-ink/55">Budget: </dt><dd className="inline break-words">{line ? line.name : "Unbudgeted"}</dd></div>
                    <div className="min-w-0"><dt className="inline text-ink/55">Paid with: </dt><dd className="inline">{paymentMethodLabel(r.paymentMethod)}</dd></div>
                    <div className="min-w-0"><dt className="inline text-ink/55">For: </dt><dd className="inline break-words">{r.purchaseKind || r.category || "—"}</dd></div>
                  </dl>
                  {r.paymentMethod === "base_card" ? <CardReconciliationNote className="mt-2" /> : null}
                  {r.status === "rejected" && r.decisionNote ? (
                    <p className="mt-2 text-sm text-rose-900">Returned: {r.decisionNote}</p>
                  ) : null}
                  {r.potentialDuplicateOfId && !r.isDuplicateDismissed ? (
                    <p className="mt-2 text-sm text-amber-900">Flagged as a possible duplicate.</p>
                  ) : null}
                  <DepartmentReceiptPreviewToggle
                    slug={slug}
                    receiptId={r.id}
                    hasFile={Boolean(r.storagePath)}
                    defaultOpen={initialPreviewOpenIds?.includes(r.id) ?? false}
                  />
                  {canReview && r.status === "submitted" && !own ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={decidingId === r.id}
                        onClick={() => void decide(r, "approve")}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-emerald-800 bg-emerald-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={decidingId === r.id}
                        onClick={() => void decide(r, "reject")}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-rose-800 bg-white px-4 py-2 text-sm font-semibold text-rose-900 hover:bg-rose-50 disabled:opacity-50"
                      >
                        Return
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
