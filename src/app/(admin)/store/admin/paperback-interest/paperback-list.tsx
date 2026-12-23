"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { formatSast, paperbackCsv, type PaperbackRow } from "@/lib/store/paperback-interest";

const BTN =
  "inline-flex min-h-11 items-center justify-center gap-2 border border-ink bg-white px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone";

/**
 * The people who asked for the printed paperback, newest first, with a CSV
 * of what's on screen. Read-only: nothing is emailed from here. Staff send
 * the payment-window email themselves once copies can be bought.
 */
export function PaperbackList({ rows, total }: { rows: PaperbackRow[]; total: number }) {
  const [copied, setCopied] = useState(false);

  function download() {
    const href = URL.createObjectURL(new Blob(["\ufeff" + paperbackCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = "paperback-interest.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  async function copyEmails() {
    try {
      await navigator.clipboard.writeText(rows.map((r) => r.email).join(", "));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  }

  if (rows.length === 0) {
    return (
      <p className="px-5 py-10 text-center text-[14px] text-[color:var(--text-tertiary)] md:px-8">
        No one has put their name down yet. They show here as soon as they do.
      </p>
    );
  }

  return (
    <div data-paperback-list="">
      <div className="grid gap-2 px-5 py-4 sm:grid-cols-2 md:max-w-xl md:px-8">
        <button type="button" onClick={download} className={BTN}>
          <Download className="h-3.5 w-3.5" aria-hidden /> Download CSV
        </button>
        <button type="button" onClick={copyEmails} className={BTN}>
          {copied ? "Copied" : "Copy all emails"}
        </button>
        {total > rows.length && (
          <p className="text-[12px] text-[color:var(--text-tertiary)] sm:col-span-2">
            Showing the newest {rows.length} of {total}. The CSV has the same {rows.length}.
          </p>
        )}
      </div>
      <ul className="divide-y divide-rule border-t border-ink">
        {rows.map((r) => (
          <li key={r.id} data-paperback-row="" className="px-5 py-3.5 md:px-8">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="min-w-0 break-words text-[15px] font-semibold text-ink">{r.name}</span>
              <span className="font-mono text-[10.5px] tracking-[0.04em] text-[color:var(--text-tertiary)]">{formatSast(r.created_at)}</span>
            </div>
            <a href={`mailto:${r.email}`} className="inline-flex min-h-11 max-w-full items-center break-all text-[14px] text-ink underline underline-offset-2">
              {r.email}
            </a>
            {(r.product_title || r.source) && (
              <p className="font-mono text-[10.5px] tracking-[0.04em] text-[color:var(--text-tertiary)]">
                {[r.product_title, r.source ? `via ${r.source}` : ""].filter(Boolean).join(" · ")}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
