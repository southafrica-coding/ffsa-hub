import Link from "next/link";
import { StatusPill } from "@/components/ffsa";
import { STATUS_LABEL, STATUS_TONE, type OpsItem } from "@/lib/operations/areas";
import { dayLabel, sastDate } from "@/lib/operations/dates";
import { isQuiet } from "@/lib/operations/messages";
import { MAINT_LABEL, maintStatus, urgencyLabel } from "@/lib/operations/maintenance";

// A list of requests and notes on the base map, a room's page and the
// buildings report. Open: status, urgency, who has it. Done: when it was
// finished, how long it took and who did it.

export function ItemRows({ items, now, done }: { items: OpsItem[]; now: Date; done?: boolean }) {
  if (items.length === 0) return <p className="px-5 py-6 text-[14px] text-[color:var(--text-tertiary)] md:px-8">Nothing here.</p>;
  return (
    <ul className="divide-y divide-rule">
      {items.map((i) => {
        const s = i.area === "maintenance" ? maintStatus(i.status) : null;
        const took = i.closed_at ? Math.max(0, Math.round((new Date(i.closed_at).getTime() - new Date(i.created_at).getTime()) / 86_400_000)) : null;
        return (
          <li key={i.id}>
            <Link href={`/operations/items/${i.id}`} className="grid gap-1.5 px-5 py-3 hover:bg-bone md:grid-cols-[1fr_200px_200px] md:items-center md:gap-4 md:px-8">
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold text-ink">{i.title}</div>
                <div className="truncate text-[13px] text-[color:var(--text-tertiary)]">
                  {[i.location, i.requested_by_name && `asked by ${i.requested_by_name}`].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusPill tone={STATUS_TONE[i.status]}>{s ? MAINT_LABEL[s] : STATUS_LABEL[i.status]}</StatusPill>
                {!done && i.urgency && (i.urgency === "urgent" || i.urgency === "asap") && (
                  <StatusPill tone={i.urgency === "urgent" ? "bad" : "warn"}>{urgencyLabel(i.urgency)}</StatusPill>
                )}
                {!done && isQuiet(i, now) && <StatusPill tone="warn">Quiet</StatusPill>}
              </div>
              <div className="text-[13px] text-[color:var(--text-secondary)]">
                {done && i.closed_at
                  ? `${dayLabel(sastDate(i.closed_at))} · took ${took === 1 ? "1 day" : `${took} days`}${i.owner_name ? ` · ${i.owner_name}` : ""}`
                  : `In ${dayLabel(sastDate(i.created_at))}${i.owner_name ? ` · ${i.owner_name}` : " · nobody yet"}`}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
