import Link from "next/link";
import { ChevronRight, MessageSquareText } from "lucide-react";
import { SectionBar, StatusPill } from "@/components/ffsa";
import { formatDue, formatPoints, type StudentAssignmentItem } from "@/lib/schools/lms-assignments";
import { buildStudentGradesSummary, type StudentGradeRow } from "@/lib/schools/lms-wave-a";

function GradeStatusPill({ status }: { status: StudentGradeRow["status"] }) {
  if (status === "graded") return <StatusPill tone="good">Graded</StatusPill>;
  if (status === "submitted") return <StatusPill tone="quiet">Submitted</StatusPill>;
  if (status === "late") return <StatusPill tone="bad">Submitted late</StatusPill>;
  if (status === "overdue") return <StatusPill tone="bad">Overdue</StatusPill>;
  return <StatusPill tone="warn">To do</StatusPill>;
}

export function StudentMyGrades({
  enrollmentId,
  items,
  showSectionBar = true,
}: {
  enrollmentId: string;
  items: StudentAssignmentItem[];
  showSectionBar?: boolean;
}) {
  const summary = buildStudentGradesSummary(items);

  return (
    <section aria-labelledby="my-grades-heading" className="px-5 pb-8 md:px-8">
      {showSectionBar ? (
        <div id="my-grades-heading">
          <SectionBar
            title="My grades"
            meta={
              summary.percent !== null
                ? `${summary.percent}% · ${summary.earnedPoints}/${summary.possiblePoints} pts`
                : `${summary.gradedCount} graded`
            }
          />
          <div className="mt-3 flex justify-end">
            <Link
              href={`/my-schools/${encodeURIComponent(enrollmentId)}/grades`}
              className="inline-flex min-h-11 items-center gap-1.5 border border-ink bg-bone px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2"
            >
              Open full My Grades
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      ) : (
        <h2 id="my-grades-heading" className="sr-only">
          My grades
        </h2>
      )}

      {/* Running total strip */}
      <div className="mt-4 grid grid-cols-2 gap-px border border-ink bg-ink sm:grid-cols-4">
        <div className="bg-white p-3.5">
          <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
            Overall
          </p>
          <p className="mt-1 text-[22px] font-bold leading-none tabular-nums text-ink">
            {summary.percent !== null ? `${summary.percent}%` : "—"}
          </p>
          <p className="mt-1 text-xs text-[color:var(--text-secondary)] tabular-nums">
            {summary.possiblePoints > 0
              ? `${summary.earnedPoints} / ${summary.possiblePoints} pts`
              : "No released grades"}
          </p>
        </div>
        <div className="bg-white p-3.5">
          <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
            Graded
          </p>
          <p className="mt-1 text-[22px] font-bold leading-none tabular-nums text-ink">
            {summary.gradedCount}
          </p>
          <p className="mt-1 text-xs text-[color:var(--text-secondary)]">Released</p>
        </div>
        <div className="bg-white p-3.5">
          <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
            Submitted
          </p>
          <p className="mt-1 text-[22px] font-bold leading-none tabular-nums text-ink">
            {summary.submittedCount}
          </p>
          <p className="mt-1 text-xs text-[color:var(--text-secondary)]">Awaiting grade</p>
        </div>
        <div className="bg-white p-3.5">
          <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
            To do
          </p>
          <p className="mt-1 text-[22px] font-bold leading-none tabular-nums text-ink">
            {summary.todoCount}
          </p>
          <p className="mt-1 text-xs text-[color:var(--text-secondary)]">Not handed in</p>
        </div>
      </div>

      {summary.rows.length === 0 ? (
        <p className="mt-4 text-sm text-[color:var(--text-secondary)]">
          No classroom assignments yet.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {summary.rows.map((row) => (
            <li key={row.assignmentId} className="border border-ink bg-white">
              <Link
                href={`/my-schools/${encodeURIComponent(enrollmentId)}/assignments/${encodeURIComponent(row.assignmentId)}`}
                className="flex min-h-14 items-start justify-between gap-3 px-4 py-3.5 hover:bg-bone"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[15px] font-semibold text-ink">{row.title}</span>
                    <GradeStatusPill status={row.status} />
                  </div>
                  <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
                    {row.points !== null
                      ? `${formatPoints(row.points, row.maxPoints)}${row.percent !== null ? ` (${row.percent}%)` : ""}`
                      : row.attemptNo > 0
                        ? `Attempt ${row.attemptNo} handed in · ${row.maxPoints} pts`
                        : row.dueAt
                          ? `Due ${formatDue(row.dueAt)} · ${row.maxPoints} pts`
                          : `${row.maxPoints} pts`}
                  </p>
                  {row.feedback ? (
                    <div className="mt-2 flex items-start gap-1.5 border-l-2 border-ink bg-bone px-2.5 py-2 text-xs text-ink">
                      <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                      <p className="min-w-0 break-words">{row.feedback}</p>
                    </div>
                  ) : null}
                </div>
                <ChevronRight
                  className="mt-1 h-4 w-4 shrink-0 text-[color:var(--text-secondary)]"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
