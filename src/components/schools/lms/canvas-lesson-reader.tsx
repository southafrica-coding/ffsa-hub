import Link from "next/link";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  MessageSquareText,
} from "lucide-react";
import { Masthead, StatusPill } from "@/components/ffsa";
import { sanitizeLessonBody } from "@/lib/schools/lms-render";
import { formatDue, formatPoints, safeHref } from "@/lib/schools/lms-assignments";
import type { LessonNavigation } from "@/lib/schools/lms-wave-a";

/**
 * Focused Canvas-style lesson reader page:
 * - Course & module progress header
 * - Lesson content (rich text or external link)
 * - Linked assignments shown inline inside the lesson (no hunting across tabs)
 * - Sticky thumb-friendly Previous / Next lesson bar (>= 44px tap targets)
 */
export function CanvasLessonReader({
  enrollmentId,
  programName,
  programCode,
  nav,
}: {
  enrollmentId: string;
  programName: string;
  programCode: string;
  nav: LessonNavigation;
}) {
  const current = nav.current;
  if (!current) {
    return (
      <div className="ffsa-screen overflow-x-hidden">
        <Masthead context={`${programCode} · Classroom`} title="Lesson not found" />
        <div className="px-5 py-6 md:px-8">
          <p className="text-sm text-[color:var(--text-secondary)]">
            This lesson is no longer available or has not been published yet.
          </p>
          <Link
            href={`/my-schools/${encodeURIComponent(enrollmentId)}`}
            className="mt-4 inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            Back to {programName}
          </Link>
        </div>
      </div>
    );
  }

  const lesson = current.lesson;
  const progressPct = nav.total > 0 ? Math.round(((nav.index + 1) / nav.total) * 100) : 0;
  const safeExternalUrl = safeHref(lesson.link_url);

  return (
    // No min-height: on a short lesson the Previous / Next bar follows the content
    // instead of being pushed to the bottom of the screen.
    <div className="ffsa-screen flex flex-col overflow-x-hidden">
      {/* Back bar */}
      <div className="border-b border-rule bg-bone px-5 py-2 md:px-8">
        <Link
          href={`/my-schools/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex min-h-11 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          {programCode} · All modules
        </Link>
      </div>

      {/* Lesson masthead + progress */}
      <Masthead
        context={`${current.courseTitle} · Module ${current.moduleIndex + 1} of ${current.moduleCount}: ${current.moduleTitle}`}
        title={lesson.title}
      />

      <div className="border-b border-ink bg-bone px-5 py-3 md:px-8">
        <div className="flex items-center justify-between gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink">
          <span>
            Lesson {nav.index + 1} of {nav.total}
          </span>
          <span className="tabular-nums">
            {nav.index + 1} of {nav.total} {nav.total === 1 ? "lesson" : "lessons"}
          </span>
        </div>
        <div
          className="mt-2 h-1.5 w-full bg-rule"
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Course lesson progress"
        >
          <div className="h-full bg-ink" style={{ width: `${progressPct}%` }} />
        </div>
      </div>

      {/* Main lesson body */}
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-5 py-6 md:px-8">
        <article className="border border-ink bg-white p-5">
          {lesson.content_type === "link" ? (
            <div className="space-y-3">
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                Lesson resource
              </p>
              {safeExternalUrl ? (
                <>
                  <p className="break-all text-sm text-[color:var(--text-secondary)]">
                    {safeExternalUrl}
                  </p>
                  <a
                    href={safeExternalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  >
                    Open resource
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                </>
              ) : (
                <p className="text-sm text-[color:var(--text-secondary)]">
                  Link unavailable for this lesson.
                </p>
              )}
            </div>
          ) : (
            <div
              className="prose prose-sm max-w-none break-words text-[15px] leading-relaxed text-ink [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-3 [&_ul]:list-disc [&_ul]:pl-5"
              dangerouslySetInnerHTML={{ __html: sanitizeLessonBody(lesson.body) }}
            />
          )}
        </article>

        {/* Inline linked assignments inside the lesson */}
        {current.linkedAssignments.length > 0 ? (
          <section aria-labelledby="lesson-assignments-heading" className="space-y-3">
            <div className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-ink" aria-hidden />
              <h2
                id="lesson-assignments-heading"
                className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-ink"
              >
                Assignment for this lesson
              </h2>
            </div>

            {current.linkedAssignments.map((item) => {
              const released = item.grade?.released_at ? item.grade : null;
              return (
                <div key={item.assignment.id} className="border-2 border-ink bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-[16px] font-semibold text-ink">
                        {item.assignment.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-[color:var(--text-secondary)]">
                        {Number(item.assignment.max_points)} points
                        {item.assignment.due_at
                          ? ` · Due ${formatDue(item.assignment.due_at)}`
                          : ""}
                      </p>
                    </div>
                    {released ? (
                      <StatusPill tone="good">
                        {formatPoints(released.points, item.assignment.max_points)}
                      </StatusPill>
                    ) : item.current ? (
                      <StatusPill tone={item.current.is_late ? "bad" : "quiet"}>
                        {item.current.is_late ? "Submitted late" : "Submitted"}
                      </StatusPill>
                    ) : item.overdue ? (
                      <StatusPill tone="bad">{item.closed ? "Closed" : "Overdue"}</StatusPill>
                    ) : (
                      <StatusPill tone="warn">To do</StatusPill>
                    )}
                  </div>

                  {item.assignment.instructions ? (
                    <p className="mt-2.5 line-clamp-3 whitespace-pre-wrap break-words text-sm text-[color:var(--text-secondary)]">
                      {item.assignment.instructions}
                    </p>
                  ) : null}

                  {released?.feedback ? (
                    <div className="mt-3 flex items-start gap-2 border-l-2 border-ink bg-bone px-3 py-2 text-xs text-ink">
                      <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                      <p className="min-w-0 break-words">{released.feedback}</p>
                    </div>
                  ) : null}

                  <div className="mt-4">
                    <Link
                      href={`/my-schools/${encodeURIComponent(enrollmentId)}/assignments/${encodeURIComponent(item.assignment.id)}`}
                      className="inline-flex min-h-11 w-full items-center justify-center gap-2 border border-ink bg-ink px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white sm:w-auto"
                    >
                      {released
                        ? item.closed
                          ? "View grade & feedback"
                          : "View grade & resubmit"
                        : item.current
                          ? "View submission"
                          : item.closed
                            ? "View assignment (closed)"
                            : item.has_draft
                              ? "Continue draft"
                              : "Open & submit assignment"}
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                  </div>
                </div>
              );
            })}
          </section>
        ) : null}
      </main>

      {/* Sticky thumb-friendly Previous / Next lesson navigation */}
      <nav
        aria-label="Lesson navigation"
        className="sticky bottom-0 z-20 border-t border-ink bg-white px-4 py-2.5 md:px-8"
      >
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
          {nav.prev ? (
            <Link
              href={`/my-schools/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(nav.prev.lesson.id)}`}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 border border-ink bg-bone px-3 py-2 text-left text-ink hover:bg-bone-2"
            >
              <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0">
                <span className="block font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                  Previous
                </span>
                <span className="block truncate text-xs font-semibold">
                  {nav.prev.lesson.title}
                </span>
              </span>
            </Link>
          ) : (
            <div className="flex-1" />
          )}

          {nav.next ? (
            <Link
              href={`/my-schools/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(nav.next.lesson.id)}`}
              className="flex min-h-11 min-w-0 flex-1 items-center justify-end gap-1.5 border border-ink bg-ink px-3 py-2 text-right text-white"
            >
              <span className="min-w-0">
                <span className="block font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-white/75">
                  Next lesson
                </span>
                <span className="block truncate text-xs font-semibold">
                  {nav.next.lesson.title}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
            </Link>
          ) : (
            <Link
              href={`/my-schools/${encodeURIComponent(enrollmentId)}`}
              className="flex min-h-11 min-w-0 flex-1 items-center justify-end gap-1.5 border border-ink bg-ink px-3 py-2 text-right text-white"
            >
              <span className="min-w-0">
                <span className="block font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-white/75">
                  Finished
                </span>
                <span className="block truncate text-xs font-semibold">Back to school</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}
