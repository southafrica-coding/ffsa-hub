import Link from "next/link";
import { ArrowRight, BookOpen, ClipboardCheck, Table2 } from "lucide-react";
import { Kpi, KpiStrip, MastheadAction, NeedsYou, NeedsYouAction, SectionBar, StatusPill } from "@/components/ffsa";
import { TrainingLmsHeader } from "./training-lms-nav";
import { trainingLmsPaths } from "@/app/(admin)/departments/[slug]/lms/has-training-lms";
import type { TrainingLmsOverview } from "@/app/(admin)/departments/[slug]/lms/_lib/load-training-lms";

const COURSE_TOOL_LINK =
  "inline-flex min-h-11 items-center border border-rule bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink";

/**
 * Entry points from the Wave A Classrooms home into the Wave B course
 * screens (Modules & lessons builder, Quizzes, Student progress).
 */
export function SchoolCourseTools({
  slug,
  courses,
}: {
  slug: string;
  courses: Array<{ id: string; title: string; published: boolean }>;
}) {
  const base = `/departments/${encodeURIComponent(slug)}/lms/courses`;
  return (
    <div className="mt-3 border-t border-rule pt-3">
      <p className="font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
        Course tools
      </p>
      {courses.length === 0 ? (
        <p className="mt-1.5 text-xs text-[color:var(--text-secondary)]">
          No courses yet. Add a course in the school classroom to build modules, lessons and quizzes.
        </p>
      ) : (
        <ul className="mt-2 space-y-3">
          {courses.map((course) => {
            const courseBase = `${base}/${encodeURIComponent(course.id)}`;
            return (
              <li key={course.id} className="min-w-0">
                <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                  <span className="min-w-0 break-words">{course.title}</span>
                  {course.published ? null : <StatusPill tone="quiet">Draft</StatusPill>}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <Link href={`${courseBase}/builder`} className={COURSE_TOOL_LINK} aria-label={`Modules & lessons for ${course.title}`}>
                    Modules &amp; lessons
                  </Link>
                  <Link href={`${courseBase}/quizzes`} className={COURSE_TOOL_LINK} aria-label={`Quizzes for ${course.title}`}>
                    Quizzes
                  </Link>
                  <Link href={`${courseBase}/progress`} className={COURSE_TOOL_LINK} aria-label={`Student progress for ${course.title}`}>
                    Student progress
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function TrainingLmsHome({
  slug,
  overview,
}: {
  slug: string;
  overview: TrainingLmsOverview;
}) {
  const paths = trainingLmsPaths(slug);

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <TrainingLmsHeader
        slug={slug}
        active="classrooms"
        context="Training · Hub Service"
        title="Classroom & LMS"
        needsGradingCount={overview.totals.needsGrading}
        actions={
          <MastheadAction href={paths.grading}>
            Open grading queue
          </MastheadAction>
        }
      />

      {overview.loadError ? (
        <div
          role="alert"
          className="border-b border-destructive bg-white px-5 py-3 text-sm text-destructive md:px-8"
        >
          {overview.loadError}
        </div>
      ) : null}

      {overview.totals.needsGrading > 0 ? (
        <NeedsYou
          action={
            <NeedsYouAction href={paths.grading}>
              Grade {overview.totals.needsGrading} now
            </NeedsYouAction>
          }
        >
          {overview.totals.needsGrading}{" "}
          {overview.totals.needsGrading === 1 ? "submission needs" : "submissions need"} grading across your schools.
        </NeedsYou>
      ) : null}

      <KpiStrip>
        <Kpi
          label="Needs grading"
          value={String(overview.totals.needsGrading)}
          lead
          tick={overview.totals.needsGrading > 0}
        />
        <Kpi label="Schools" value={String(overview.totals.activeSchools)} />
        <Kpi label="Late" value={String(overview.totals.late)} />
        <Kpi label="Missing" value={String(overview.totals.missing)} />
      </KpiStrip>

      <section aria-labelledby="schools-classrooms-heading" className="px-5 py-6 md:px-8">
        <div id="schools-classrooms-heading">
          <SectionBar
            title="School classrooms"
            meta={`${overview.schools.length} ${overview.schools.length === 1 ? "school" : "schools"}`}
          />
        </div>

        {overview.schools.length === 0 ? (
          <div className="mt-4 border border-ink bg-white p-6">
            <p className="text-[15px] font-semibold">No school classrooms yet</p>
            <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
              Once a school is active under Training, its classroom, assignments, and gradebook appear here.
            </p>
            <Link
              href="/schools"
              className="mt-4 inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
            >
              Open Schools
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {overview.schools.map((school) => (
              <article
                key={school.programId}
                className="flex min-w-0 flex-col justify-between border border-ink bg-white p-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                        {school.programCode}
                      </p>
                      <h2 className="mt-0.5 truncate text-[17px] font-semibold text-ink">
                        {school.programName}
                      </h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {school.needsGradingCount > 0 ? (
                        <StatusPill tone="warn">{school.needsGradingCount} to grade</StatusPill>
                      ) : (
                        <StatusPill tone="good">Caught up</StatusPill>
                      )}
                      {school.heldDraftCount > 0 ? (
                        <StatusPill tone="quiet">{school.heldDraftCount} held</StatusPill>
                      ) : null}
                    </div>
                  </div>

                  <dl className="mt-3 grid grid-cols-3 gap-2 border-y border-rule py-2.5 text-left">
                    <div>
                      <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Students
                      </dt>
                      <dd className="text-[15px] font-semibold tabular-nums">{school.studentCount}</dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Assignments
                      </dt>
                      <dd className="text-[15px] font-semibold tabular-nums">{school.assignmentCount}</dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Missing / Late
                      </dt>
                      <dd className="text-[15px] font-semibold tabular-nums">
                        {school.missingCount} / {school.lateCount}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {school.needsGradingCount > 0 ? (
                    <Link
                      href={`${paths.grading}?program=${encodeURIComponent(school.programId)}`}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 border border-ink bg-ink px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-white"
                    >
                      <ClipboardCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Grade ({school.needsGradingCount})
                    </Link>
                  ) : null}
                  <Link
                    href={paths.gradebook(school.programId)}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 border border-ink bg-bone px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:bg-bone-2"
                  >
                    <Table2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    Gradebook
                  </Link>
                  <Link
                    href={`/schools/${encodeURIComponent(school.programId)}?tab=classroom`}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 border border-rule bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink"
                  >
                    <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    Classroom
                  </Link>
                </div>

                <SchoolCourseTools slug={slug} courses={school.courses ?? []} />
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
