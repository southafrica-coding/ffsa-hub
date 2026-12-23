"use client";

// Failed lockups on the OPS dashboard (/operations). LIVE rows come from
// the server; in DEMO the card reads this tab's demo state, so a lockup
// recorded in the demo shows here too. Nothing is read from the database
// in demo mode.

import Link from "next/link";
import { ACCESS_PAGE_BASE } from "@/lib/operations/building-access/paths";
import { useEffect, useState } from "react";
import { SectionBar } from "@/components/ffsa";
import type { FailedLockup, Snapshot } from "@/lib/operations/building-access/types";
import { DEMO_STORAGE_KEY } from "./use-access";
import { fmtDay } from "./ui";

export function OpsLockupsCard({ mode, lockups }: { mode: "demo" | "live"; lockups: FailedLockup[] }) {
  const [rows, setRows] = useState(lockups);
  useEffect(() => {
    if (mode !== "demo") return;
    try {
      const raw = window.sessionStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) setRows((JSON.parse(raw) as Snapshot).lockups ?? lockups);
    } catch {
      // keep the seed
    }
  }, [mode, lockups]);
  const recent = rows.filter((f) => Date.parse(f.occurredOn) > Date.now() - 30 * 86400_000);
  return (
    <section aria-label="Failed lockups" data-ops-lockups>
      <SectionBar title={mode === "demo" ? "Failed lockups · demo data" : "Failed lockups"} meta={`${recent.length} in 30 days`} />
      {recent.length === 0 ? (
        <p className="px-5 py-4 text-[14px] text-[color:var(--text-tertiary)] md:px-8">None in the last 30 days.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {recent.slice(0, 3).map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 md:px-8">
              <span className="min-w-0 truncate text-[15px] font-semibold text-ink">{f.personName}</span>
              <span className="text-[13px] text-[color:var(--text-tertiary)]">{fmtDay(f.occurredOn)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="px-5 pb-4 md:px-8">
        <Link href={`${ACCESS_PAGE_BASE}/lockups`} className="inline-flex min-h-11 items-center text-[14px] font-semibold text-ink underline">
          Building access and lockups
        </Link>
      </div>
    </section>
  );
}
