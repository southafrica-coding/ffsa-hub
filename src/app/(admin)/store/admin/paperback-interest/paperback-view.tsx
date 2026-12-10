import Link from "next/link";
import { Kpi, KpiStrip, Masthead, SectionBar } from "@/components/ffsa";
import { formatSast, type ListResult } from "@/lib/store/paperback-interest";
import { PaperbackList } from "./paperback-list";

/** The staff screen. Presentational: page.tsx loads, this draws. */
export function PaperbackInterestView({ res }: { res: ListResult }) {
  return (
    <div className="ffsa-screen">
      <Masthead
        context="Media · Store"
        title="Paperback interest"
        actions={
          <Link href="/store/admin" className="inline-flex min-h-11 items-center border border-ink bg-bone px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2">
            Store admin
          </Link>
        }
      />
      {res.ok ? (
        <>
          <KpiStrip>
            <Kpi label="Interested" value={String(res.total)} lead />
            <Kpi label="Latest sign-up" value={res.rows[0] ? formatSast(res.rows[0].created_at).split(",")[0].replace(/ \d{4}$/, "") : "None yet"} size={30} foot="Nothing is emailed from here" />
          </KpiStrip>
          <p className="border-b border-rule px-5 py-4 text-[13px] leading-relaxed text-[color:var(--text-secondary)] md:px-8">
            These people asked to hear when the printed paperback can be bought. They haven&apos;t paid or been promised a price. When copies are ready and the final price is set, email them the payment window yourself.
          </p>
          <SectionBar title="People" meta="NEWEST FIRST" />
          <PaperbackList rows={res.rows} total={res.total} />
        </>
      ) : (
        <p className="px-5 py-10 text-[14px] leading-relaxed text-[color:var(--text-secondary)] md:px-8" data-paperback-unavailable="">
          {res.kind === "unavailable"
            ? "Not available yet. The paperback list hasn't been switched on for this Hub, so there's nothing to show."
            : "The list didn't load. Please refresh and try again."}
        </p>
      )}
    </div>
  );
}
