"use client";

import { useEffect, useState } from "react";
import { feeToInput, loadAdminShippingFee, parseFeeInput, saveAdminShippingFee } from "@/lib/store/shipping-client";
import { formatZar } from "@/lib/store/money";

type Status =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "loadError"; message: string }
  | { kind: "unavailable"; message: string }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

/**
 * One flat shipping fee for the whole Store, South Africa only. Collecting at
 * the base stays free. Buyers see the fee at checkout as "Ship in South Africa".
 */
export function ShippingFeeForm({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [saved, setSaved] = useState<number | null>(null); // fee in cents; null = not set
  const [value, setValue] = useState("");

  function load() {
    setStatus({ kind: "loading" });
    void loadAdminShippingFee().then((r) => {
      if (!r.ok) return setStatus(r.unavailable ? { kind: "unavailable", message: r.message } : { kind: "loadError", message: r.message });
      setSaved(r.feeCents);
      setValue(r.feeCents === null ? "" : feeToInput(r.feeCents));
      setStatus({ kind: "ready" });
    });
  }
  useEffect(load, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (status.kind === "unavailable") return;
    const parsed = parseFeeInput(value);
    if (!parsed.ok) return setStatus({ kind: "error", message: parsed.message });
    setStatus({ kind: "saving" });
    const r = await saveAdminShippingFee(parsed.cents);
    if (!r.ok) {
      if (r.unavailable) return setStatus({ kind: "unavailable", message: r.message });
      return setStatus({ kind: "error", message: r.message });
    }
    setSaved(r.feeCents);
    setValue(r.feeCents === null ? "" : feeToInput(r.feeCents));
    setStatus({ kind: "saved" });
  }

  const unavailable = status.kind === "unavailable";
  const busy = status.kind === "loading" || status.kind === "saving";
  const canEdit = canManage && !unavailable && status.kind !== "loading";
  const message = status.kind === "error" || status.kind === "loadError" || status.kind === "unavailable" ? status.message : null;

  return (
    <form onSubmit={save} className="space-y-4 px-5 py-5 md:max-w-xl md:px-8" noValidate>
      <p className="text-[14px] text-[color:var(--text-secondary)]">
        One fee per order, however many things are in it. Shipping is for South Africa only. Collecting at the base is always free.
      </p>

      <div>
        <label htmlFor="shipping-fee" className="mono-label mb-1.5 block">Shipping fee (rand)</label>
        <div className="flex items-stretch gap-2">
          <div className="relative min-w-0 flex-1">
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-[15px] text-[color:var(--text-tertiary)]">R</span>
            <input
              id="shipping-fee"
              inputMode="decimal"
              autoComplete="off"
              disabled={!canEdit}
              value={value}
              placeholder={saved === null ? "" : "85"}
              onChange={(e) => {
                setValue(e.target.value);
                if (status.kind === "saved" || status.kind === "error") setStatus({ kind: "ready" });
              }}
              aria-invalid={status.kind === "error" ? true : undefined}
              aria-describedby="shipping-fee-note"
              className="block h-12 w-full border border-rule-strong bg-white pl-8 pr-3.5 text-[15px] tabular-nums text-ink outline-none transition-colors placeholder:text-[color:var(--text-quiet)] focus:border-ink disabled:opacity-60"
            />
          </div>
          {canManage && (
            <button
              type="submit"
              disabled={busy || unavailable}
              className="inline-flex min-h-12 shrink-0 items-center justify-center border border-ink bg-ink px-5 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-white transition-colors hover:bg-[var(--ink-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status.kind === "saving" ? "Saving…" : "Save"}
            </button>
          )}
        </div>
        <p id="shipping-fee-note" className="mt-1.5 text-[12px] text-[color:var(--text-tertiary)]">
          {status.kind === "loading"
            ? "Loading the current fee…"
            : unavailable
              ? ""
              : saved === null
                ? "No shipping fee set yet"
                : saved === 0
                  ? "Shipping is free right now."
                  : `Buyers pay ${formatZar(saved)} to ship an order.`}
        </p>
      </div>

      {!canManage && status.kind !== "loadError" && status.kind !== "unavailable" && (
        <p className="border-l-2 border-ink bg-bone px-4 py-3 text-[13px]">You can see the fee but not change it. Ask someone with Store manage access.</p>
      )}
      {status.kind === "saved" && (
        <p role="status" className="border-l-2 border-grass bg-bone px-4 py-3 text-[13px]">Saved. Checkout now shows this fee.</p>
      )}
      {message && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-destructive bg-bone px-4 py-3 text-[13px]">
          <span className="min-w-0">{message}</span>
          {status.kind === "loadError" && (
            <button type="button" onClick={load} className="inline-flex min-h-11 items-center px-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] underline decoration-yellow decoration-2 underline-offset-4">
              Try again
            </button>
          )}
        </div>
      )}
    </form>
  );
}
