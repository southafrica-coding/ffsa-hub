"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { receiptStatusLabel } from "@/lib/finance/base-receipts-client";

export const BTN =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-ink bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-bone/40 disabled:cursor-not-allowed disabled:opacity-50";
export const BTN_PRIMARY =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-ink bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--ink-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50";
export const BTN_DANGER =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-rose-800 bg-white px-4 py-2 text-sm font-semibold text-rose-900 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50";
export const INPUT =
  "block min-h-[44px] w-full min-w-0 border border-ink/40 bg-white px-3 py-2 text-base text-ink focus:border-ink focus:outline-none";
export const LABEL = "mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink/70";
export const CARD = "border border-ink/20 bg-white p-4 md:p-5";

export function StatusPill({ status }: { status: string }) {
  const tone: Record<string, string> = {
    needs_info: "border-violet-700/30 bg-violet-50 text-violet-900",
    submitted: "border-amber-700/30 bg-amber-50 text-amber-900",
    approved: "border-emerald-700/30 bg-emerald-50 text-emerald-900",
    synced_xero: "border-sky-700/30 bg-sky-50 text-sky-900",
    rejected: "border-rose-700/30 bg-rose-50 text-rose-900",
  };
  return (
    <span
      className={`inline-flex shrink-0 items-center border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em] ${tone[status] ?? "border-ink/30 bg-bone/30 text-ink"}`}
    >
      {receiptStatusLabel(status)}
    </span>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "error" | "success"; children: ReactNode }) {
  const cls = {
    info: "border-ink/20 bg-bone/20 text-ink",
    warn: "border-amber-700/40 bg-amber-50 text-amber-950",
    error: "border-rose-700/40 bg-rose-50 text-rose-950",
    success: "border-emerald-700/40 bg-emerald-50 text-emerald-950",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`border px-4 py-3 text-sm leading-relaxed ${cls}`}>
      {children}
    </div>
  );
}

/** Two-tap inline delete: first tap reveals "Confirm delete" / "Cancel". Never uses window.confirm. */
export function ConfirmDelete({
  label = "Delete",
  confirmLabel = "Confirm delete",
  question,
  onConfirm,
  disabled,
  busy,
}: {
  label?: string;
  confirmLabel?: string;
  question?: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  busy?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button type="button" className={BTN_DANGER} disabled={disabled} onClick={() => setArmed(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label={question ?? "Confirm delete"}>
      {question ? <span className="text-sm text-ink">{question}</span> : null}
      <button
        type="button"
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-rose-800 bg-rose-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        disabled={busy}
        onClick={() => {
          setArmed(false);
          void onConfirm();
        }}
      >
        {busy ? "Deleting…" : confirmLabel}
      </button>
      <button type="button" className={BTN} disabled={busy} onClick={() => setArmed(false)}>
        Cancel
      </button>
    </span>
  );
}

export function DepartmentMoneyNav({
  slug,
  current,
  showFinance,
}: {
  slug: string;
  current: "receipts" | "budgets";
  showFinance?: boolean;
}) {
  const base = `/departments/${encodeURIComponent(slug)}`;
  const items = [
    { key: "department", href: base, label: "Department" },
    { key: "receipts", href: `${base}/receipts`, label: "Receipts" },
    { key: "budgets", href: `${base}/budgets`, label: "Budgets" },
    ...(showFinance ? [{ key: "finance", href: "/finance/receipts", label: "Finance receipts" }] : []),
  ];
  return (
    <nav aria-label="Department money" className="flex flex-wrap gap-2 border-b border-ink/15 px-5 py-3 md:px-8">
      {items.map((item) => {
        const active = item.key === current;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-[44px] min-w-[44px] items-center border px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] ${
              active ? "border-ink bg-ink text-white" : "border-ink/30 bg-white text-ink hover:bg-bone/40"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
}

/** Card-receipt reconciliation copy (live Xero audit, 24 Dec 2026: card spend is reconciled from the bank feed). */
export const CARD_RECONCILIATION_COPY =
  "Approved Base bank card receipts stay coded in the Hub for bank-feed reconciliation, which avoids duplicate entries in Xero.";

/** Plain-English copy for department submitters (first-time staff), no finance jargon. */
export const DEPARTMENT_CARD_COPY = "Finance matches Base card receipts directly to the bank statement.";

export function CardReconciliationNote({ className = "" }: { className?: string }) {
  return (
    <p className={`text-xs text-ink/70 ${className}`} data-testid="card-reconciliation-note">
      {DEPARTMENT_CARD_COPY}
    </p>
  );
}
