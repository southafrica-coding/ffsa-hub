"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Kpi, KpiStrip, StatusPill } from "@/components/ffsa";
import { GradeDrawer } from "./grade-drawer";
import { TrainingLmsHeader } from "./training-lms-nav";
import { trainingLmsPaths } from "@/app/(admin)/departments/[slug]/lms/has-training-lms";
import {
  filterGradebookRows,
  type GradebookAssignment,
  type GradebookCell,
  type GradebookFilter,
  type GradebookStudentRow,
  type GradebookSummary,
} from "@/lib/schools/lms-wave-a";

type SchoolOption = { programId: string; programName: string; programCode: string };

const FILTER_OPTIONS: Array<{ key: GradebookFilter; label: string }> = [
  { key: "all", label: "All students" },
  { key: "needs_grading", label: "Needs grading" },
  { key: "missing", label: "Missing work" },
  { key: "late", label: "Late" },
];

function CellBadge({ cell, maxPoints }: { cell: GradebookCell; maxPoints: number }) {
  if (cell.status === "released" && cell.points !== null) {
    return (
      <span className="font-semibold tabular-nums text-ink">
        {cell.points}/{maxPoints}
      </span>
    );
  }
  if (cell.status === "graded" && cell.points !== null) {
    return (
      <StatusPill tone="quiet">
        Draft {cell.points}/{maxPoints}
      </StatusPill>
    );
  }
  if (cell.status === "late") return <StatusPill tone="bad">Late · Grade</StatusPill>;
  if (cell.status === "submitted") return <StatusPill tone="warn">To grade</StatusPill>;
  if (cell.status === "not_due") return <span className="text-xs text-[color:var(--text-secondary)]">Not due</span>;
  return <span className="text-xs text-[color:var(--text-secondary)]">Missing</span>;
}

export function GradebookView({
  slug,
  program,
  schools,
  assignments,
  rows,
  summary,
  loadError = null,
}: {
  slug: string;
  program: { id: string; name: string; code: string };
  schools: SchoolOption[];
  assignments: GradebookAssignment[];
  rows: GradebookStudentRow[];
  summary: GradebookSummary;
  loadError?: string | null;
}) {
  const router = useRouter();
  const paths = trainingLmsPaths(slug);
  const [filter, setFilter] = useState<GradebookFilter>("all");
  const [search, setSearch] = useState("");
  const [gradingTarget, setGradingTarget] = useState<{
    assignmentId: string;
    maxPoints: number;
    enrollmentId: string;
  } | null>(null);

  const visibleRows = useMemo(
    () => filterGradebookRows(rows, { filter, search }),
    [rows, filter, search]
  );

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <TrainingLmsHeader
        slug={slug}
        active="gradebook"
        context={`Training · ${program.code} Gradebook`}
        title={program.name}
        needsGradingCount={summary.totalNeedsGrading}
      />

      {loadError ? (
        <div
          role="alert"
          className="border-b border-destructive bg-white px-5 py-3 text-sm text-destructive md:px-8"
        >
          {loadError}
        </div>
      ) : null}

      <KpiStrip>
        <Kpi
          label="Class average"
          value={summary.averagePercent !== null ? `${summary.averagePercent}%` : "—"}
          lead
          tick={summary.averagePercent !== null}
        />
        <Kpi label="Needs grading" value={String(summary.totalNeedsGrading)} />
        <Kpi label="Missing" value={String(summary.totalMissing)} />
        <Kpi label="Late" value={String(summary.totalLate)} />
      </KpiStrip>

      {/* Filters + school switcher */}
      <div className="border-b border-ink bg-bone px-5 py-3 md:px-8">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-secondary)]"
              aria-hidden
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student name…"
              aria-label="Search students in gradebook"
              className="h-11 bg-white pl-9"
            />
          </div>

          {schools.length > 1 ? (
            <label className="flex items-center gap-2">
              <span className="sr-only">Switch school gradebook</span>
              <select
                value={program.id}
                onChange={(e) => router.push(paths.gradebook(e.target.value))}
                aria-label="Switch school gradebook"
                className="min-h-11 w-full border border-ink bg-white px-3 text-sm md:w-64"
              >
                {schools.map((s) => (
                  <option key={s.programId} value={s.programId}>
                    {s.programCode} · {s.programName}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter gradebook">
          {FILTER_OPTIONS.map((opt) => {
            const on = filter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setFilter(opt.key)}
                aria-pressed={on}
                className={
                  on
                    ? "min-h-11 border border-ink bg-ink px-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-white"
                    : "min-h-11 border border-rule bg-white px-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink"
                }
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="px-5 py-6 md:px-8">
        {visibleRows.length === 0 ? (
          <div className="border border-ink bg-white p-6 text-sm text-[color:var(--text-secondary)]">
            {rows.length === 0
              ? "No enrolled students or published assignments in this school yet."
              : "No students match your current filter."}
          </div>
        ) : (
          <>
            {/* Mobile 390px cards (zero horizontal overflow) */}
            <div className="space-y-4 md:hidden">
              {visibleRows.map((row) => (
                <article
                  key={row.enrollmentId}
                  className="border border-ink bg-white"
                >
                  <div className="flex items-start justify-between gap-3 border-b border-rule px-4 py-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-[16px] font-semibold text-ink">
                        {row.studentName}
                      </h2>
                      <p className="mt-0.5 text-xs text-[color:var(--text-secondary)] tabular-nums">
                        {row.possiblePoints > 0
                          ? `${row.earnedPoints} / ${row.possiblePoints} pts`
                          : "No graded assignments yet"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="block text-[20px] font-bold leading-none tabular-nums text-ink">
                        {row.percent !== null ? `${row.percent}%` : "—"}
                      </span>
                    </div>
                  </div>

                  {(row.needsGradingCount > 0 || row.missingCount > 0 || row.lateCount > 0) ? (
                    <div className="flex flex-wrap gap-1.5 border-b border-rule bg-bone px-4 py-2">
                      {row.needsGradingCount > 0 ? (
                        <StatusPill tone="warn">{row.needsGradingCount} to grade</StatusPill>
                      ) : null}
                      {row.missingCount > 0 ? (
                        <StatusPill tone="quiet">{row.missingCount} missing</StatusPill>
                      ) : null}
                      {row.lateCount > 0 ? (
                        <StatusPill tone="bad">{row.lateCount} late</StatusPill>
                      ) : null}
                    </div>
                  ) : null}

                  <ul className="divide-y divide-rule">
                    {assignments.map((asg) => {
                      const cell = row.cells[asg.id];
                      const canOpenGrader = Boolean(cell && cell.status !== "missing" && cell.status !== "not_due");
                      return (
                        <li
                          key={asg.id}
                          className="flex min-h-12 items-center justify-between gap-3 px-4 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ink">{asg.title}</p>
                            <p className="truncate text-xs text-[color:var(--text-secondary)]">
                              {asg.courseTitle} · {asg.maxPoints} pts
                            </p>
                          </div>
                          {canOpenGrader && cell ? (
                            <button
                              type="button"
                              onClick={() =>
                                setGradingTarget({
                                  assignmentId: asg.id,
                                  maxPoints: asg.maxPoints,
                                  enrollmentId: row.enrollmentId,
                                })
                              }
                              className="inline-flex min-h-11 shrink-0 items-center border border-ink bg-bone px-3 text-xs font-medium text-ink hover:bg-bone-2"
                            >
                              <CellBadge cell={cell} maxPoints={asg.maxPoints} />
                            </button>
                          ) : (
                            <span className="shrink-0 text-xs text-[color:var(--text-secondary)]">
                              {cell?.status === "not_due" ? "Not due" : "Missing"}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </article>
              ))}
            </div>

            {/* Desktop table (md and up) */}
            <div className="hidden overflow-x-auto border border-ink bg-white md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-ink bg-bone">
                    <th className="sticky left-0 z-10 min-w-[200px] border-r border-rule bg-bone px-4 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink">
                      Student
                    </th>
                    <th className="min-w-[110px] border-r border-rule px-4 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink">
                      Total
                    </th>
                    {assignments.map((asg) => (
                      <th
                        key={asg.id}
                        className="min-w-[150px] border-r border-rule px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink last:border-r-0"
                      >
                        <span className="block truncate">{asg.title}</span>
                        <span className="block font-normal text-[color:var(--text-secondary)]">
                          {asg.maxPoints} pts
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {visibleRows.map((row) => (
                    <tr key={row.enrollmentId} className="hover:bg-bone/60">
                      <td className="sticky left-0 z-10 border-r border-rule bg-white px-4 py-3 font-medium text-ink">
                        <span className="block truncate">{row.studentName}</span>
                        <span className="mt-0.5 block text-xs text-[color:var(--text-secondary)]">
                          {row.missingCount > 0 ? `${row.missingCount} missing` : "All submitted"}
                          {row.lateCount > 0 ? ` · ${row.lateCount} late` : ""}
                        </span>
                      </td>
                      <td className="border-r border-rule px-4 py-3 tabular-nums">
                        <span className="block font-semibold">
                          {row.percent !== null ? `${row.percent}%` : "—"}
                        </span>
                        <span className="block text-xs text-[color:var(--text-secondary)]">
                          {row.possiblePoints > 0
                            ? `${row.earnedPoints}/${row.possiblePoints}`
                            : "—"}
                        </span>
                      </td>
                      {assignments.map((asg) => {
                        const cell = row.cells[asg.id];
                        const canGrade = Boolean(cell && cell.status !== "missing" && cell.status !== "not_due");
                        return (
                          <td
                            key={asg.id}
                            className="border-r border-rule px-3 py-2 last:border-r-0"
                          >
                            {canGrade && cell ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setGradingTarget({
                                    assignmentId: asg.id,
                                    maxPoints: asg.maxPoints,
                                    enrollmentId: row.enrollmentId,
                                  })
                                }
                                className="inline-flex min-h-11 w-full items-center justify-start px-2 text-left hover:bg-bone"
                              >
                                <CellBadge cell={cell} maxPoints={asg.maxPoints} />
                              </button>
                            ) : (
                              <span className="px-2 text-xs text-[color:var(--text-secondary)]">
                                {cell?.status === "not_due" ? "Not due" : "Missing"}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {gradingTarget ? (
        <GradeDrawer
          programId={program.id}
          assignmentId={gradingTarget.assignmentId}
          maxPoints={gradingTarget.maxPoints}
          enrollmentId={gradingTarget.enrollmentId}
          onClose={() => setGradingTarget(null)}
          onChanged={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}
