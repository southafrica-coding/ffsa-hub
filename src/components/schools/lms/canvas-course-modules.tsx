import Link from "next/link";
import { BookOpen, ChevronRight, ClipboardList, ExternalLink } from "lucide-react";
import { SectionBar, StatusPill } from "@/components/ffsa";
import type { LmsCourseTree } from "@/lib/schools/lms-content";
import { formatPoints, type StudentAssignmentItem } from "@/lib/schools/lms-assignments";
import { flattenCourseLessons } from "@/lib/schools/lms-wave-a";

/**
 * Canvas-style course & module list for students.
 * Replaces nested <details> accordions with clean module sections where
 * every lesson opens a focused lesson page with Previous/Next navigation
 * and inline linked assignments.
 */
export function CanvasCourseModules({
  enrollmentId,
  courses,
  assignments = [],
}: {
  enrollmentId: string;
  courses: LmsCourseTree[];
  assignments?: StudentAssignmentItem[];
}) {
  const { lessons } = flattenCourseLessons(courses, assignments);
  const linkedByLessonId = new Map<string, StudentAssignmentItem[]>();
  for (const node of lessons) {
    if (node.linkedAssignments.length > 0) {
      linkedByLessonId.set(node.lesson.id, node.linkedAssignments);
    }
  }

  return (
    <section aria-labelledby="classroom-heading" className="px-5 pb-8 md:px-8">
      <div id="classroom-heading">
        <SectionBar
          title="Classroom modules"
          meta={`${lessons.length} ${lessons.length === 1 ? "lesson" : "lessons"}`}
        />
      </div>

      {courses.length === 0 ? (
        <p className="py-6 text-sm text-[color:var(--text-secondary)]">
          Nothing published for your school yet.
        </p>
      ) : (
        <div className="mt-4 space-y-6">
          {courses.map((course) => (
            <div key={course.id} className="space-y-4">
              <div className="border-b border-rule pb-2">
                <h2 className="text-[17px] font-semibold text-ink">{course.title}</h2>
                {course.description ? (
                  <p className="mt-0.5 text-sm text-[color:var(--text-secondary)]">
                    {course.description}
                  </p>
                ) : null}
              </div>

              {course.modules.length === 0 ? (
                <p className="text-sm text-[color:var(--text-secondary)]">No modules published yet.</p>
              ) : (
                course.modules.map((mod, modIdx) => (
                  <div key={mod.id} className="border border-ink bg-white">
                    <div className="flex items-center justify-between gap-2 border-b border-ink bg-bone px-4 py-2.5">
                      <h3 className="min-w-0 truncate font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-ink">
                        Module {modIdx + 1} · {mod.title}
                      </h3>
                      <span className="shrink-0 font-mono text-[10px] text-[color:var(--text-secondary)]">
                        {mod.lessons.length} {mod.lessons.length === 1 ? "lesson" : "lessons"}
                      </span>
                    </div>

                    {mod.lessons.length === 0 ? (
                      <p className="px-4 py-3 text-sm text-[color:var(--text-secondary)]">
                        No lessons in this module yet.
                      </p>
                    ) : (
                      <ol className="divide-y divide-rule">
                        {mod.lessons.map((lesson, lessonIdx) => {
                          const linked = linkedByLessonId.get(lesson.id) ?? [];
                          return (
                            <li key={lesson.id}>
                              <Link
                                href={`/my-schools/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(lesson.id)}`}
                                className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-bone"
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-3">
                                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center border border-ink bg-bone font-mono text-[10px] font-bold text-ink">
                                    {lessonIdx + 1}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <span className="block truncate text-[15px] font-semibold text-ink">
                                      {lesson.title}
                                    </span>
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[color:var(--text-secondary)]">
                                      <span className="inline-flex items-center gap-1">
                                        {lesson.content_type === "link" ? (
                                          <>
                                            <ExternalLink className="h-3 w-3" aria-hidden />
                                            Link resource
                                          </>
                                        ) : (
                                          <>
                                            <BookOpen className="h-3 w-3" aria-hidden />
                                            Lesson
                                          </>
                                        )}
                                      </span>
                                      {linked.map((a) => (
                                        <span
                                          key={a.assignment.id}
                                          className="inline-flex items-center gap-1"
                                        >
                                          <ClipboardList className="h-3 w-3" aria-hidden />
                                          {a.grade?.released_at ? (
                                            <StatusPill tone="good">
                                              {formatPoints(a.grade.points, a.assignment.max_points)}
                                            </StatusPill>
                                          ) : a.current ? (
                                            <StatusPill tone="quiet">Submitted</StatusPill>
                                          ) : a.overdue ? (
                                            <StatusPill tone="bad">Overdue</StatusPill>
                                          ) : (
                                            <StatusPill tone="warn">Assignment</StatusPill>
                                          )}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                                <ChevronRight
                                  className="h-4 w-4 shrink-0 text-[color:var(--text-secondary)]"
                                  aria-hidden
                                />
                              </Link>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                ))
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
