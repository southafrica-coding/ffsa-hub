"use client";

import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { interestClient, type InterestClient } from "@/lib/interest/client";
import type { InterestPageWithCounts } from "@/lib/interest/types";
import { formatSast } from "@/lib/interest/validation";
import { ActionLink, InterestNotice, LabelTag, LoadError, Loading, Panel, StatusTag, useInterestLoad } from "./ui";

/** Staff list of interest pages: cards on phones, a table from md up. */
export function InterestPagesList({ canManage, client = interestClient }: { canManage: boolean; client?: InterestClient }) {
  const { state, reload } = useInterestLoad(() => client.listPages(), []);

  return (
    <div className="space-y-4" data-interest-list="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-[13px] leading-snug text-[color:var(--text-secondary)]">
          Quick sign-up pages for one event or topic. Every sign-up gets the page&apos;s label, so you can gauge interest. Only people who tick &ldquo;Keep me updated&rdquo; give marketing consent.
        </p>
        {canManage && (
          <ActionLink href="/communications/interest/new" className="w-full sm:w-auto">
            <Plus className="h-3.5 w-3.5" aria-hidden /> New sign-up page
          </ActionLink>
        )}
      </div>

      {state.status === "loading" && <Loading />}
      {state.status === "error" && <LoadError error={state.error} onRetry={reload} />}
      {state.status === "ready" && state.data.length === 0 && (
        <InterestNotice
          title="No sign-up pages yet"
          body={canManage ? "Make one for your next event or topic. It takes about a minute, and you get a link and QR code to share." : "When a communications manager makes one, it shows here."}
          action={canManage ? <ActionLink href="/communications/interest/new">New sign-up page</ActionLink> : undefined}
        />
      )}
      {state.status === "ready" && state.data.length > 0 && <Rows pages={state.data} />}
    </div>
  );
}

/** The list uses the API's own state (contract: not_open_yet | open | closed). */
function closeLine(p: InterestPageWithCounts): string {
  if (p.state === "not_open_yet") return p.opensAt ? `Opens ${formatSast(p.opensAt, false)}` : "Not open yet";
  if (p.isClosed) return "Closed by staff";
  if (p.closesAt) return `${p.state === "closed" ? "Closed" : "Closes"} ${formatSast(p.closesAt, false)}`;
  return "No close date";
}

function Rows({ pages }: { pages: InterestPageWithCounts[] }) {
  return (
    <Panel title="Sign-up pages" meta={`${pages.length} ${pages.length === 1 ? "page" : "pages"}`}>
      {/* Phone: one tappable card per page. */}
      <ul className="divide-y divide-rule md:hidden">
        {pages.map((p) => (
          <li key={p.id}>
            <Link href={`/communications/interest/${p.id}`} className="flex min-h-11 items-center gap-3 px-4 py-3.5 no-underline hover:bg-bone">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words text-[15px] font-semibold leading-snug text-ink">{p.title}</span>
                  <StatusTag status={p.state} />
                </div>
                {p.labelName && <LabelTag name={p.labelName} />}
                <p className="font-mono text-[10.5px] tracking-[0.06em] text-[color:var(--text-tertiary)]">
                  <strong className="text-ink">{p.signupCount}</strong> sign-ups · {closeLine(p)}
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--text-tertiary)]" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {/* Desktop table. */}
      <div className="hidden md:block">
        <table className="w-full text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-ink">
              {["Page", "Label", "Sign-ups", "Status", ""].map((h, i) => (
                <th key={i} className={`mono-label px-5 py-3 ${h === "Sign-ups" ? "text-right" : ""}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {pages.map((p) => (
              <tr key={p.id} className="hover:bg-bone">
                <td className="px-5 py-3">
                  <Link href={`/communications/interest/${p.id}`} className="inline-flex min-h-11 items-center font-semibold text-ink hover:underline">{p.title}</Link>
                  <div className="font-mono text-[11px] text-[color:var(--text-tertiary)]">/interest/{p.slug}</div>
                </td>
                <td className="px-5 py-3">{p.labelName && <LabelTag name={p.labelName} />}</td>
                <td className="px-5 py-3 text-right font-display text-[22px] font-black tabular-nums">{p.signupCount}</td>
                <td className="px-5 py-3">
                  <StatusTag status={p.state} />
                  <div className="mt-1 font-mono text-[10.5px] text-[color:var(--text-tertiary)]">{closeLine(p)}</div>
                </td>
                <td className="px-5 py-3 text-right">
                  <ActionLink tone="outline" href={`/communications/interest/${p.id}`} aria-label={`View ${p.title}`}>View</ActionLink>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
