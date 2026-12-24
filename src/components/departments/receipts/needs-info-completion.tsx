"use client";

import { useState } from "react";
import {
  PURCHASE_KIND_SUGGESTIONS,
  centsFromRandInput,
  completeDepartmentReceipt,
  formatRand,
  paymentMethodLabel,
  randInputFromCents,
  type BudgetLineDto,
  type PaymentCardDto,
  type PaymentMethod,
  type ReceiptDto545,
} from "@/lib/finance/base-receipts-client";
import { BTN, BTN_PRIMARY, CardReconciliationNote, INPUT, LABEL, Notice, StatusPill, formatShortDate } from "./receipts-ui-shared";
import DepartmentReceiptPreviewToggle from "./department-receipt-preview-toggle";

/** Submitter completes a needs_info receipt (often from #receipts on Slack) via PATCH /api/departments/[slug]/receipts/[id]. */
export default function NeedsInfoCompletion({
  slug,
  receipt,
  departmentName,
  lines,
  cards,
  onDone,
  previewOpen = false,
  detailsOpen = false,
}: {
  slug: string;
  receipt: ReceiptDto545;
  departmentName: string;
  lines: (BudgetLineDto & { budgetName: string })[];
  cards: PaymentCardDto[];
  onDone: () => void;
  /** Start with the receipt preview expanded (tests / previews). */
  previewOpen?: boolean;
  /** Test/preview hook: start with the completion form open. */
  detailsOpen?: boolean;
}) {
  const [open, setOpen] = useState(detailsOpen);
  const placeholderVendor = receipt.merchant === "Unknown vendor";
  const placeholderAmount = receipt.amountCents <= 1;
  const [merchant, setMerchant] = useState(placeholderVendor ? "" : receipt.merchant);
  const [amount, setAmount] = useState(placeholderAmount ? "" : randInputFromCents(receipt.amountCents));
  const [date, setDate] = useState(receipt.receiptDate);
  const [lineId, setLineId] = useState(receipt.budgetLineId ?? "");
  const [method, setMethod] = useState<PaymentMethod | "">(receipt.paymentMethod ?? "");
  const [cardId, setCardId] = useState(receipt.paymentCardId ?? "");
  const [kind, setKind] = useState(receipt.purchaseKind ?? "");
  const [notes, setNotes] = useState(receipt.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `ni-${receipt.id}`;

  const save = async (submit: boolean) => {
    const amountCents = centsFromRandInput(amount);
    if (submit) {
      if (!merchant.trim()) return setError("Add the shop or vendor name.");
      if (amountCents === null || amountCents <= 1) return setError("Add the total amount on the receipt, in rand.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError("Choose the date on the receipt.");
      if (!method) return setError("Choose how this was paid.");
      if (method === "base_card" && !cardId) return setError("Choose which Base bank card was used.");
    }
    setError(null);
    setSaving(true);
    const res = await completeDepartmentReceipt(slug, receipt.id, {
      ...(merchant.trim() ? { merchant: merchant.trim() } : {}),
      ...(amountCents !== null && amountCents > 0 ? { amountCents } : {}),
      ...(date ? { receiptDate: date } : {}),
      budgetLineId: lineId || null,
      ...(method ? { paymentMethod: method } : {}),
      paymentCardId: method === "base_card" ? cardId || null : null,
      purchaseKind: kind.trim() || null,
      notes: notes.trim() || null,
      ...(submit ? { status: "submitted" as const } : {}),
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setOpen(false);
    onDone();
  };

  return (
    <li className="border border-ink/15 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <span className="min-w-0 text-sm text-ink">
          <span className="font-semibold">{placeholderVendor ? "Vendor not read yet" : receipt.merchant}</span> ·{" "}
          {placeholderAmount ? "Amount not read yet" : formatRand(receipt.amountCents)} · {formatShortDate(receipt.receiptDate)}
          {receipt.sourceChannel === "slack" ? <span className="text-ink/60"> · from Slack</span> : null}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <StatusPill status={receipt.status} />
          <button type="button" className={open ? BTN : BTN_PRIMARY} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Close" : "Complete details"}
          </button>
        </span>
      </div>
      <div className="px-3 pb-2">
        <DepartmentReceiptPreviewToggle slug={slug} receiptId={receipt.id} hasFile={Boolean(receipt.storagePath)} defaultOpen={previewOpen} />
      </div>
      {open ? (
        <div className="flex flex-col gap-4 border-t border-ink/10 px-3 py-4">
          {receipt.decisionNote ? <Notice tone="warn">Finance asked: {receipt.decisionNote}</Notice> : null}
          <div className="grid min-w-0 gap-3 sm:grid-cols-3">
            <div className="min-w-0">
              <label htmlFor={`${id}-merchant`} className={LABEL}>Vendor</label>
              <input id={`${id}-merchant`} className={INPUT} maxLength={160} value={merchant} onChange={(e) => setMerchant(e.target.value)} />
            </div>
            <div className="min-w-0">
              <label htmlFor={`${id}-amount`} className={LABEL}>Total (R)</label>
              <input id={`${id}-amount`} inputMode="decimal" className={INPUT} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="min-w-0">
              <label htmlFor={`${id}-date`} className={LABEL}>Date</label>
              <input id={`${id}-date`} type="date" className={INPUT} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <span className={LABEL}>Department</span>
              <div className="flex min-h-[44px] items-center border border-ink/20 bg-bone/20 px-3 text-base text-ink">{departmentName}</div>
            </div>
            <div className="min-w-0">
              <label htmlFor={`${id}-line`} className={LABEL}>Ministry budget line</label>
              <select id={`${id}-line`} className={INPUT} value={lineId} onChange={(e) => setLineId(e.target.value)}>
                <option value="">Unbudgeted — tag to department</option>
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>{l.budgetName} · {l.name}</option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor={`${id}-method`} className={LABEL}>Payment method</label>
              <select id={`${id}-method`} className={INPUT} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | "")}>
                <option value="">Choose how it was paid</option>
                {(["base_card", "cash", "personal_reimbursement"] as PaymentMethod[]).map((m) => (
                  <option key={m} value={m}>{paymentMethodLabel(m)}</option>
                ))}
              </select>
            </div>
            {method === "base_card" ? (
              <div className="min-w-0">
              <div className="min-w-0">
                <label htmlFor={`${id}-card`} className={LABEL}>Which card?</label>
                <select id={`${id}-card`} className={INPUT} value={cardId} onChange={(e) => setCardId(e.target.value)}>
                  <option value="">Choose a card</option>
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}{c.last4 ? ` ···· ${c.last4}` : ""}</option>
                  ))}
                </select>
              </div>
              <CardReconciliationNote className="mt-2" />
              </div>
            ) : null}
            <div className="min-w-0">
              <label htmlFor={`${id}-kind`} className={LABEL}>What was it for?</label>
              <input id={`${id}-kind`} className={INPUT} maxLength={64} list={`${id}-kinds`} value={kind} onChange={(e) => setKind(e.target.value)} />
              <datalist id={`${id}-kinds`}>
                {PURCHASE_KIND_SUGGESTIONS.map((k) => <option key={k} value={k} />)}
              </datalist>
            </div>
            <div className="min-w-0">
              <label htmlFor={`${id}-notes`} className={LABEL}>Note for Finance (optional)</label>
              <input id={`${id}-notes`} className={INPUT} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_PRIMARY} disabled={saving} onClick={() => void save(true)}>
              {saving ? "Saving…" : "Submit to Finance"}
            </button>
            <button type="button" className={BTN} disabled={saving} onClick={() => void save(false)}>
              Save for later
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
