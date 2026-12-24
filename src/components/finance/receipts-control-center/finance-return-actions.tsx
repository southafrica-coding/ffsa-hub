"use client";

import { useState } from "react";
import {
  MAX_RETURN_REASON_LENGTH,
  returnFinanceReceipt,
  validateReturnReason,
  type FinanceReturnAction,
  type ReceiptDto545,
} from "@/lib/finance/base-receipts-client";
import { BTN, BTN_DANGER, INPUT, LABEL, Notice } from "@/components/departments/receipts/receipts-ui-shared";

export type FinanceReturnMode = null | "needs_info" | "reject" | "reject_duplicate";

export interface FinanceReturnActionsProps {
  receiptId: string;
  /** Called after a successful return/reject with the updated receipt. */
  onDone: (receipt: ReceiptDto545, action: FinanceReturnAction) => void;
  /** Show the "Reject as duplicate" shortcut (duplicate alert banner). */
  duplicate?: boolean;
  /** Test hook: start with a form open. */
  initialMode?: FinanceReturnMode;
}

/** Finance return-for-info / reject via POST /api/finance/receipts/[id]/return (finance staff, not the submitter). */
export default function FinanceReturnActions({ receiptId, onDone, duplicate = false, initialMode = null }: FinanceReturnActionsProps) {
  const [mode, setMode] = useState<FinanceReturnMode>(initialMode);
  const [reason, setReason] = useState(initialMode === "reject_duplicate" ? "Duplicate receipt" : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = (m: Exclude<FinanceReturnMode, null>) => {
    setMode(m);
    setReason(m === "reject_duplicate" ? "Duplicate receipt" : "");
    setError(null);
  };

  const confirm = async () => {
    if (!mode) return;
    const problem = validateReturnReason(reason);
    if (problem) return setError(problem);
    const action: FinanceReturnAction = mode === "needs_info" ? "needs_info" : "reject";
    setBusy(true);
    const res = await returnFinanceReceipt(receiptId, { action, reason });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setMode(null);
    onDone(res.data.receipt, action);
  };

  if (!mode) {
    return (
      <div className="flex flex-wrap gap-2" data-testid="finance-return-actions">
        {duplicate ? (
          <button type="button" className={BTN_DANGER} onClick={() => open("reject_duplicate")}>
            Reject as duplicate
          </button>
        ) : (
          <>
            <button type="button" className={BTN} onClick={() => open("needs_info")}>
              Return for info
            </button>
            <button type="button" className={BTN_DANGER} onClick={() => open("reject")}>
              Reject
            </button>
          </>
        )}
      </div>
    );
  }

  const isReturn = mode === "needs_info";
  const id = `fr-${receiptId}-${mode}`;
  return (
    <div className="flex min-w-0 flex-col gap-2 border border-ink/20 bg-bone/10 p-3" role="group" aria-label={isReturn ? "Return for info" : "Reject receipt"}>
      <label htmlFor={id} className={LABEL}>
        {isReturn ? "What does the submitter need to fix? (required)" : "Reason for rejecting (required)"}
      </label>
      <input
        id={id}
        className={INPUT}
        maxLength={MAX_RETURN_REASON_LENGTH}
        value={reason}
        placeholder={isReturn ? "Please upload a clearer photo or confirm the amount" : "e.g. Duplicate receipt"}
        onChange={(e) => setReason(e.target.value)}
      />
      {isReturn ? (
        <p className="text-xs text-ink/65">The receipt goes back to Needs info so the submitter can fix it and resubmit.</p>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void confirm()}
          className={
            isReturn
              ? "inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-ink bg-ink px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              : "inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-rose-800 bg-rose-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          }
        >
          {busy ? "Saving…" : isReturn ? "Confirm return" : "Confirm reject"}
        </button>
        <button type="button" className={BTN} disabled={busy} onClick={() => setMode(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
