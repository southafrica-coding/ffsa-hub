import { Masthead, MastheadAction } from "@/components/ffsa";
import { Button } from "@/components/ui/button";
import { sastDate } from "@/lib/operations/dates";
import { rangeWords } from "@/lib/operations/rooms";
import { opsContext } from "../../context";
import { field, label } from "../../ops-forms";
import { loadBuildingsReport, reportQuery, type ReportParams } from "../report-data";
import { ReportView } from "../report-view";

export const dynamic = "force-dynamic";

// Operations → Buildings & spaces → the report: what was finished, by
// building and room, for a month or any dates, the whole base or one
// building. For leadership: "Print or save as PDF" opens a clean page.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shift = (m: string, n: number) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);

export default async function BuildingsReportPage({ searchParams }: { searchParams: Promise<ReportParams> }) {
  const sp = await searchParams;
  const { supabase } = await opsContext({ teamOnly: true });
  const { report, month, buildings, rooms, building } = await loadBuildingsReport(supabase, sp);
  const thisMonth = sastDate().slice(0, 7);
  const q = (m: string) => reportQuery(m, report.range, building?.code ?? null);
  const title = month ? monthName(month) : rangeWords(report.range);

  return (
    <div className="ffsa-screen">
      <Masthead
        context={`Operations · Buildings report${building ? ` · ${building.name}` : ""}`}
        title={title}
        actions={
          <>
            {month && <MastheadAction href={`/operations/buildings/report?${q(shift(month, -1))}`}>← {MONTHS[Number(shift(month, -1).slice(5, 7)) - 1]}</MastheadAction>}
            {month && month < thisMonth && (
              <MastheadAction href={`/operations/buildings/report?${q(shift(month, 1))}`}>{MONTHS[Number(shift(month, 1).slice(5, 7)) - 1]} →</MastheadAction>
            )}
            <MastheadAction href="/operations/buildings">Base map</MastheadAction>
          </>
        }
      />

      {/* Any dates and one building: a plain GET form, so the URL is the report. */}
      <form method="get" className="grid gap-3 border-b border-rule px-5 py-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end md:px-8">
        <label>
          <span className={label}>From</span>
          <input className={field} type="date" name="from" defaultValue={report.range.from} max={sastDate()} />
        </label>
        <label>
          <span className={label}>To</span>
          <input className={field} type="date" name="to" defaultValue={report.range.to} max={sastDate()} />
        </label>
        <label>
          <span className={label}>Building</span>
          <select className={field} name="b" defaultValue={building?.code ?? ""}>
            <option value="">The whole base</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.code}>{b.name}</option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline">Show</Button>
          <a
            href={`/print/operations/buildings?${reportQuery(month, report.range, building?.code ?? null)}`}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 items-center bg-ink px-4 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
          >
            Print or PDF
          </a>
        </div>
      </form>

      <ReportView report={report} building={building} rooms={rooms} />
    </div>
  );
}
