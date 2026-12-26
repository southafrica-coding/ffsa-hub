import Link from "next/link";
import type { DepartmentHome, RockStatus } from "@/lib/departments/ui-contract";
import { currentQuarter } from "@/lib/departments/quarter";
import { formatDayRange } from "@/lib/format/sa-time";
import { statusLabel } from "@/lib/okrs/progress";
import { l10Pages } from "@/components/departments/l10/api";
import { LiveScorecardGlance } from "./department-l10-glance";

const ROCK_LABEL: Record<RockStatus, string> = {
  on_track: "On track",
  off_track: "Off track",
  done: "Done",
};

const ROCK_DOT: Record<RockStatus, string> = {
  on_track: "bg-[color:var(--green)]",
  off_track: "bg-[color:var(--amber-border)]",
  done: "bg-[color:var(--text-muted)]",
};

/**
 * Cockpit L10 live view, at a glance: the weekly scorecard (live), the
 * quarterly goals (rocks) and the team goals (OKRs), with plain-English labels.
 * Shown on the department overview and on the weekly meetings (L10) page.
 */
export function DepartmentCockpit({
  model,
  hasL10Teams,
  heading = "This week, at a glance",
  showMeetingLink = true,
}: {
  model: DepartmentHome;
  hasL10Teams: boolean;
  heading?: string;
  /** False on the weekly meetings page itself, where the link would point at the current page. */
  showMeetingLink?: boolean;
}) {
  const { department } = model;
  const slug = department.slug;
  const rocks = model.rocks ?? [];
  const quarter = currentQuarter();
  const onTrack = rocks.filter((rock) => rock.status === "on_track").length;
  const offTrack = rocks.filter((rock) => rock.status === "off_track").length;
  const done = rocks.filter((rock) => rock.status === "done").length;
  const okrs = model.okrs;
  const keyResults = (okrs?.objectives ?? []).flatMap((objective) =>
    objective.keyResults.map((result) => ({
      id: result.id,
      title: result.label ? objective.title + " · " + result.label : objective.title,
      status: result.status,
    }))
  );
  const moving = keyResults.filter(
    (result) => result.status === "moving_forward" || result.status === "in_progress" || result.status === "complete"
  ).length;
  const pages = l10Pages(slug);

  return (
    <section aria-labelledby="dept-cockpit-heading" data-department-cockpit className="min-w-0 px-5 py-5 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[color:var(--text-muted)]">
            Weekly meeting overview · {quarter}
          </p>
          <h2 id="dept-cockpit-heading" className="mt-1 font-condensed text-2xl font-bold uppercase leading-tight tracking-tight text-ink md:text-3xl">
            {heading}
          </h2>
        </div>
        {hasL10Teams && showMeetingLink ? (
          <Link
            href={pages.teams}
            className="inline-flex min-h-11 items-center border border-ink bg-yellow px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-brand-black hover:bg-ink hover:text-white"
          >
            Open weekly meetings
          </Link>
        ) : null}
      </div>
      <p className="mt-2 max-w-prose text-sm text-[color:var(--text-secondary)]">
        The weekly meeting (called L10) is a short check-in on the numbers, the quarterly goals and anything stuck.
      </p>

      <div className="mt-4 grid min-w-0 gap-3 lg:grid-cols-3">
        <LiveScorecardGlance slug={slug} enabled={hasL10Teams} />

        <section aria-labelledby="dept-rocks-heading" data-cockpit-rocks className="min-w-0 border border-border bg-white">
          <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border px-4 py-3">
            <h3 id="dept-rocks-heading" className="text-sm font-semibold text-ink">Quarterly goals</h3>
            <span className="text-xs text-[color:var(--text-muted)]">This quarter · {quarter}</span>
          </header>
          <div className="border-b border-border px-4 py-3">
            <p className="text-2xl font-semibold tabular-nums text-ink">
              {rocks.length > 0 ? onTrack + "/" + rocks.length : "—"}
              <span className="ml-2 text-xs font-normal text-[color:var(--text-secondary)]">on track</span>
            </p>
            <p className="mt-0.5 text-[11px] text-[color:var(--text-secondary)]">
              {rocks.length > 0 ? offTrack + " off track · " + done + " done" : "No quarterly goals set for " + quarter + " yet"}
            </p>
          </div>
          {rocks.length > 0 ? (
            <ul className="divide-y divide-border">
              {rocks.slice(0, 5).map((rock) => (
                <li key={rock.id} className="flex items-start gap-2.5 px-4 py-2.5">
                  <span className={"mt-1.5 h-2 w-2 shrink-0 rounded-full " + ROCK_DOT[rock.status]} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{rock.title}</p>
                    <p className="text-xs text-[color:var(--text-secondary)]">
                      {rock.owner}
                      {rock.dueOn ? " · Due " + formatDayRange(rock.dueOn) : ""}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-[color:var(--text-secondary)]">{ROCK_LABEL[rock.status]}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="border-t border-border px-4 py-2">
            <Link
              href={"/departments/" + encodeURIComponent(slug) + "?tab=rocks"}
              className="inline-flex min-h-11 items-center text-xs font-semibold uppercase tracking-[0.1em] text-ink underline-offset-4 hover:underline"
            >
              See all quarterly goals →
            </Link>
          </div>
        </section>

        <section aria-labelledby="dept-okrs-heading" data-cockpit-okrs className="min-w-0 border border-border bg-white">
          <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border px-4 py-3">
            <h3 id="dept-okrs-heading" className="text-sm font-semibold text-ink">Team goals</h3>
            <span className="text-xs text-[color:var(--text-muted)]">
              OKRs{okrs?.cycleName ? " · " + okrs.cycleName : ""}
            </span>
          </header>
          {okrs ? (
            <>
              <div className="border-b border-border px-4 py-3">
                <p className="text-2xl font-semibold tabular-nums text-ink">
                  {keyResults.length > 0 ? moving + "/" + keyResults.length : "—"}
                  <span className="ml-2 text-xs font-normal text-[color:var(--text-secondary)]">moving forward</span>
                </p>
                <p className="mt-0.5 text-[11px] text-[color:var(--text-secondary)]">
                  {keyResults.length > 0
                    ? keyResults.length + (keyResults.length === 1 ? " goal measure" : " goal measures") + " this cycle"
                    : "No goals added for this cycle yet"}
                </p>
              </div>
              {keyResults.length > 0 ? (
                <ul className="divide-y divide-border">
                  {keyResults.slice(0, 5).map((result) => (
                    <li key={result.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                      <p className="min-w-0 text-sm font-medium text-ink">{result.title}</p>
                      <span className="shrink-0 text-xs font-medium text-[color:var(--text-secondary)]">{statusLabel(result.status)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="border-t border-border px-4 py-2">
                <Link
                  href={okrs.href}
                  className="inline-flex min-h-11 items-center text-xs font-semibold uppercase tracking-[0.1em] text-ink underline-offset-4 hover:underline"
                >
                  Open team goals →
                </Link>
              </div>
            </>
          ) : (
            <p className="px-4 py-4 text-sm text-[color:var(--text-secondary)]">Team goals aren&apos;t available for this department yet.</p>
          )}
        </section>
      </div>
    </section>
  );
}
