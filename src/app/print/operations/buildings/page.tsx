import { opsContext } from "@/app/(admin)/operations/context";
import { PrintButton } from "@/app/(admin)/operations/buildings/buildings-forms";
import { loadBuildingsReport, type ReportParams } from "@/app/(admin)/operations/buildings/report-data";
import { ReportView } from "@/app/(admin)/operations/buildings/report-view";
import { rangeWords } from "@/lib/operations/rooms";

export const dynamic = "force-dynamic";

// The buildings report on its own, no Hub menus: for printing or saving as
// a PDF to send to leadership. Same report as /operations/buildings/report.

export default async function PrintBuildingsReport({ searchParams }: { searchParams: Promise<ReportParams> }) {
  const sp = await searchParams;
  const { supabase } = await opsContext({ teamOnly: true });
  const { report, building, rooms } = await loadBuildingsReport(supabase, sp);
  const printed = new Date().toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Johannesburg" });

  return (
    <div className="min-h-screen bg-white text-ink" style={{ colorScheme: "light" }}>
      <style>{`
        @media print {
          .no-print { display: none !important; }
          @page { margin: 14mm; }
          body { background: #ffffff !important; }
        }
      `}</style>
      <div className="mx-auto max-w-4xl py-6">
        <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 px-5 md:px-8">
          <p className="mono-label">FFSA Hub · Operations</p>
          <PrintButton />
        </div>
        <header className="border-b-2 border-ink px-5 pb-4 md:px-8">
          <div className="mono-label">Fire &amp; Fragrance South Africa · Buildings report{building ? ` · ${building.name}` : ""}</div>
          <h1 className="mt-2 font-display text-[40px] font-black uppercase leading-none">{rangeWords(report.range)}</h1>
          <p className="mt-2 text-[13px] text-[color:var(--text-tertiary)]">Maintenance requests and needs-fixing notes from the Hub. Printed {printed}.</p>
        </header>
        <ReportView report={report} building={building} rooms={rooms} />
      </div>
    </div>
  );
}
