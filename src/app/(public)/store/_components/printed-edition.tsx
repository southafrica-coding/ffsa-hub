import Link from "next/link";
import { formatZar } from "@/lib/store/money";
import { PRINTED_FULFILMENT, PRINTED_NOT_SHIPPED, PRINTED_PAY_NOW, PRINTED_READY_LABEL } from "@/lib/store/printed-edition";
import { CoverImage } from "./ui";

/**
 * On the digital Year-End Review page: the printed book as an alternative to
 * the R 50 digital edition. A link to the printed product's own page, where
 * the price, the date and the buy buttons live. Server component, no state.
 */
export function PrintedEditionOffer({
  href,
  title,
  coverSrc,
  priceCents,
}: {
  href: string;
  title: string;
  coverSrc: string | null;
  priceCents: number;
}) {
  return (
    <section aria-labelledby="printed-offer-h" data-printed-offer="" className="mt-10 border border-ink bg-white">
      <div className="flex gap-4 p-4">
        <div className="w-[72px] shrink-0 self-start sm:w-24">
          <CoverImage src={coverSrc} title={title} compact className="border border-ink" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-1.5">
            <span className="chip">Printed book</span>
            <span className="chip" data-active="true">Ready {PRINTED_READY_LABEL}</span>
          </div>
          <h2 id="printed-offer-h" className="mt-2 font-display text-[22px] font-black uppercase leading-[1.05] text-ink">Want it in print?</h2>
          <p className="numeral mt-1 text-[26px]">{formatZar(priceCents)}</p>
        </div>
      </div>
      <div className="space-y-3 border-t border-rule px-4 pb-4 pt-3">
        <p className="text-[14px] leading-relaxed text-ink">
          <strong>{PRINTED_NOT_SHIPPED}</strong> {PRINTED_PAY_NOW} {PRINTED_FULFILMENT}
        </p>
        <Link
          href={href}
          className="inline-flex min-h-12 w-full items-center justify-center border border-ink bg-ink px-5 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-white transition-colors hover:bg-[var(--ink-bg-hover)] sm:w-auto"
        >
          Order the printed book
        </Link>
        <p className="text-[12px] leading-snug text-[color:var(--text-tertiary)]">Prefer to read it now? The digital edition above opens straight away.</p>
      </div>
    </section>
  );
}

/**
 * On the printed product's page, straight above the buy buttons: the one
 * thing a buyer must know before paying. `showOptions` adds the shipping /
 * collection sentence (off at checkout, where the choice itself is on screen).
 */
export function PrintedEditionNotice({ showOptions = true }: { showOptions?: boolean }) {
  return (
    <div data-printed-notice="" role="note" className="border-l-[3px] border-yellow bg-bone px-4 py-3">
      <p className="text-[15px] font-bold leading-snug text-ink">{PRINTED_NOT_SHIPPED}</p>
      <p className="mt-1 text-[14px] leading-relaxed text-[color:var(--text-secondary)]">
        {PRINTED_PAY_NOW}
        {showOptions ? ` ${PRINTED_FULFILMENT}` : ""}
      </p>
    </div>
  );
}

/** Shown instead of the buy buttons if the product row doesn't match what we promised. */
export function PrintedEditionUnavailable() {
  return (
    <p role="status" className="border-l-2 border-ink bg-bone px-4 py-3 text-[14px] leading-relaxed text-[color:var(--text-secondary)]">
      The printed book can&apos;t be ordered right now. Please check back soon.
    </p>
  );
}

/** "Read it today": the digital edition, from the printed page. */
export function DigitalEditionLink({ href, priceCents }: { href: string; priceCents: number }) {
  return (
    <p className="mt-5 text-[13px] text-[color:var(--text-secondary)]">
      Want to read it today?{" "}
      <Link href={href} className="inline-flex min-h-11 items-center font-semibold text-ink underline decoration-yellow decoration-2 underline-offset-4">
        Digital edition, {formatZar(priceCents)}
      </Link>
    </p>
  );
}
