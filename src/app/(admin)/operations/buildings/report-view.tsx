import { dayLabel, sastDate } from "@/lib/operations/dates";
import { MAINT_LABEL, maintStatus, urgencyLabel } from "@/lib/operations/maintenance";
import { type BuildingsReport, type Building } from "@/lib/operations/rooms";
import type { OpsItem } from "@/lib/operations/areas";

// The buildings report's body: the same on screen and on paper. Plain
// markup, no links that matter on paper, black rules, no colour needed.

const took = (i: OpsItem) =>
  Math.max(0, Math.round((new Date(i.closed_at!).getTime() - new Date(i.created_at).getTime()) / 86_400_000));
const status = (i: OpsItem) => {
  const s = i.area === "maintenance" ? maintStatus(i.status) : null;
  return s ? MAINT_LABEL[s] : i.status === "wont_do" ? "Won't do" : "Open";
};

export function ReportView({ report, building, rooms }: { report: BuildingsReport; building: Building | null; rooms: { id: string; code: string }[] }) {
  const code = new Map(rooms.map((r) => [r.id, r.code]));
  const where = (i: OpsItem) => (i.room_id && code.get(i.room_id)) || i.location || "Somewhere else";
  const r = report;
  return (
    <div className="report">
      <div className="grid grid-cols-2 border-b border-ink md:grid-cols-4 print:grid-cols-4">
        <Fig label="Finished" value={r.finished.length} foot={building ? `In ${building.name}` : "Across the base"} />
        <Fig label="Came in" value={r.cameIn.length} />
        <Fig label="Days to finish" value={r.avgDaysToFinish ?? "–"} foot="On average" />
        <Fig label="Still open" value={r.stillOpen.length} foot="Today" />
      </div>

      {r.topRooms.length > 0 && (
        <Section title="Rooms that came up most" meta={`${r.topRooms.length}`}>
          <ul className="divide-y divide-rule">
            {r.topRooms.map((t) => (
              <li key={t.room.id} className="flex items-baseline justify-between gap-3 px-5 py-2.5 md:px-8">
                <span className="text-[15px] font-semibold text-ink">{t.room.code}</span>
                <span className="text-[13px] text-[color:var(--text-secondary)]">{t.count} came in</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Finished, by building and room" meta={`${r.finished.length}`}>
        {r.finishedByBuilding.length === 0 ? (
          <Empty>Nothing was finished in this time.</Empty>
        ) : (
          r.finishedByBuilding.map((g) => (
            <div key={g.label} className="break-inside-avoid border-b border-rule">
              <div className="flex items-baseline justify-between gap-3 bg-bone px-5 py-2 md:px-8 print:bg-transparent">
                <span className="font-display text-[17px] font-black uppercase">{g.label}</span>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-[color:var(--text-tertiary)]">{g.count} finished</span>
              </div>
              <ul className="divide-y divide-rule">
                {g.rooms.map((line) =>
                  line.items.map((i) => (
                    <li key={i.id} className="grid gap-0.5 px-5 py-2.5 md:grid-cols-[90px_1fr_220px] md:gap-4 md:px-8 print:grid-cols-[90px_1fr_220px] print:gap-4">
                      <span className="text-[14px] font-semibold text-ink">{line.room?.code ?? i.location ?? "—"}</span>
                      <span className="min-w-0 text-[14px] text-ink">{i.title}</span>
                      <span className="text-[13px] text-[color:var(--text-secondary)]">
                        {dayLabel(sastDate(i.closed_at!))} · took {took(i) === 1 ? "1 day" : `${took(i)} days`}
                        {i.owner_name ? ` · ${i.owner_name}` : ""}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            </div>
          ))
        )}
      </Section>

      <Section title="Came in" meta={`${r.cameIn.length}`}>
        <Lines items={r.cameIn} where={where} />
      </Section>

      <Section title="Still open" meta={`${r.stillOpen.length}`}>
        <Lines items={r.stillOpen} where={where} open />
      </Section>
    </div>
  );
}

function Fig({ label, value, foot }: { label: string; value: number | string; foot?: string }) {
  return (
    <div className="border-r border-rule px-5 py-4 last:border-r-0 md:px-8">
      <div className="mono-label">{label}</div>
      <div className="numeral mt-1 text-[40px] leading-none">{value}</div>
      {foot && <div className="mt-1 text-[12px] text-[color:var(--text-tertiary)]">{foot}</div>}
    </div>
  );
}

function Section({ title, meta, children }: { title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="section-bar print:border-b-2 print:border-ink print:bg-transparent print:text-ink">
        <span className="section-bar-title">{title}</span>
        {meta && <span className="section-bar-meta">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="px-5 py-5 text-[14px] text-[color:var(--text-tertiary)] md:px-8">{children}</p>
);

function Lines({ items, where, open }: { items: OpsItem[]; where: (i: OpsItem) => string; open?: boolean }) {
  if (items.length === 0) return <Empty>None.</Empty>;
  return (
    <ul className="divide-y divide-rule">
      {items.map((i) => (
        <li key={i.id} className="grid gap-0.5 px-5 py-2.5 md:grid-cols-[90px_1fr_220px] md:gap-4 md:px-8 print:grid-cols-[90px_1fr_220px] print:gap-4">
          <span className="truncate text-[14px] font-semibold text-ink">{where(i)}</span>
          <span className="min-w-0 text-[14px] text-ink">{i.title}</span>
          <span className="text-[13px] text-[color:var(--text-secondary)]">
            {[`In ${dayLabel(sastDate(i.created_at))}`, status(i), open ? urgencyLabel(i.urgency) : null].filter(Boolean).join(" · ")}
          </span>
        </li>
      ))}
    </ul>
  );
}
