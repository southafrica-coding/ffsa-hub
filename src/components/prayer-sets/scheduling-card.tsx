"use client";

/**
 * The manager-only way in from /prayer-room: one slim row above the module,
 * shown only to people who can schedule prayer sets (Jaden, Lizaan, prayer
 * room staff). Not in the sidebar on purpose.
 */

import Link from "next/link";

export function SchedulingCard() {
  return (
    <Link
      href="/prayer-room/scheduling"
      data-testid="prayer-set-scheduling-card"
      className="group flex min-h-14 items-center justify-between gap-3 border-b border-ink bg-bone px-5 py-3 hover:bg-bone-2 md:px-8"
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className="shrink-0 bg-ink px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-yellow">
          Manager
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[14.5px] font-semibold text-ink">Prayer set scheduling</span>
          <span className="block truncate text-[12.5px] text-[color:var(--text-tertiary)]">
            Eligible list, rotations, answers and teams
          </span>
        </span>
      </span>
      <span aria-hidden className="shrink-0 font-mono text-[14px] font-bold text-ink transition-transform group-hover:translate-x-0.5">
        →
      </span>
    </Link>
  );
}
