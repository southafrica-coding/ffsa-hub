import Link from "next/link";
import type { AlarmShortcut } from "@/lib/operations/building-access/shortcut";

/**
 * r10: the big Alarm button on the dashboard (Home on the Departments stack). The server decides `shortcut`
 * (alarmShortcutFor); without alarm control nothing is rendered at all.
 */
export function AlarmShortcutCard({ shortcut }: { shortcut: AlarmShortcut }) {
  if (!shortcut.show) return null;
  return (
    <div className="px-5 pt-4 md:px-8">
      <Link
        href="/alarm"
        data-testid="alarm-shortcut"
        className="flex min-h-20 w-full min-w-0 items-center justify-between gap-4 border-2 border-ink bg-ink px-5 py-4 text-white no-underline hover:bg-[var(--ink-bg-hover)]"
      >
        <span className="min-w-0">
          <span className="block font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-yellow">
            Building alarm{shortcut.demo ? " · Demo" : ""}
          </span>
          <span className="mt-1 block text-[22px] font-semibold leading-tight">Alarm</span>
          <span className="mt-0.5 block text-[14px] text-white/80">Arm, stay or disarm</span>
        </span>
        <span aria-hidden className="shrink-0 text-[28px] leading-none">→</span>
      </Link>
    </div>
  );
}
