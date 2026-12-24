"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BookOpen, CheckCircle2, ChevronDown, ChevronUp, Lock } from "lucide-react";
import { Kpi, KpiStrip, Masthead, StatusPill } from "@/components/ffsa";
import {
  WaveBErrorNotice,
  WaveBLoadingSkeleton,
  WaveBUnavailableBanner,
  StudentWaveBNav,
} from "./wave-b-shell";
import {
  getMyProgressApi,
  listCourseModulesApi,
  listCourseQuizzesApi,
  type CourseModule,
  type Quiz,
  type MyProgressSummary,
} from "@/lib/schools/lms-wave-b-client";

export function StudentMyProgress({
  enrollmentId,
  programLabel = "My School",
  initialProgress,
  initialCourseModules,
}: {
  enrollmentId: string;
  programLabel?: string;
  initialProgress?: MyProgressSummary;
  initialCourseModules?: Record<string, CourseModule[]>;
}) {
  const [progress, setProgress] = useState<MyProgressSummary | null>(initialProgress ?? null);
  const [modulesByCourse, setModulesByCourse] = useState<Record<string, CourseModule[]>>(
    initialCourseModules ?? {}
  );
  const [quizzesByCourse, setQuizzesByCourse] = useState<Record<string, Quiz[]>>({});
  const [expandedCourseId, setExpandedCourseId] = useState<string | null>(
    initialProgress?.courses[0]?.courseId ?? null
  );
  const [loadingCourseId, setLoadingCourseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(initialProgress === undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadMyProgress = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnavailable(false);
    const res = await getMyProgressApi();
    if (!res.ok) {
      if (res.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(res.error.message);
      setLoading(false);
      return;
    }
    setProgress(res.data);
    const firstCourseId = res.data.courses[0]?.courseId ?? null;
    if (firstCourseId) {
      setExpandedCourseId(firstCourseId);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (initialProgress === undefined) void loadMyProgress();
  }, [initialProgress, loadMyProgress]);

  const loadCourseDetails = useCallback(async (courseId: string) => {
    setLoadingCourseId(courseId);
    const [modRes, quizRes] = await Promise.all([
      listCourseModulesApi(courseId),
      listCourseQuizzesApi(courseId, { status: "published" }),
    ]);
    setLoadingCourseId(null);
    if (modRes.ok) {
      setModulesByCourse((prev) => ({ ...prev, [courseId]: modRes.data.modules }));
    }
    if (quizRes.ok) {
      setQuizzesByCourse((prev) => ({ ...prev, [courseId]: quizRes.data.quizzes }));
    }
  }, []);

  // S2: when a course is expanded by default on mount or after load, fetch its modules immediately.
  useEffect(() => {
    if (!expandedCourseId) return;
    if (modulesByCourse[expandedCourseId]) return;
    void loadCourseDetails(expandedCourseId);
  }, [expandedCourseId, modulesByCourse, loadCourseDetails]);

  async function toggleCourse(courseId: string) {
    if (expandedCourseId === courseId) {
      setExpandedCourseId(null);
      return;
    }
    setExpandedCourseId(courseId);
  }

  return (
    <div className="ffsa-screen">
      <div className="border-b border-rule bg-bone px-5 py-2 md:px-8">
        <Link
          href={`/my-schools/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex min-h-11 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          {programLabel}
        </Link>
      </div>
      <Masthead context={`${programLabel} · Classroom`} title="My progress" />
      <StudentWaveBNav
        enrollmentId={enrollmentId}
        active="progress"
        quizId={
          expandedCourseId ? quizzesByCourse[expandedCourseId]?.[0]?.id ?? null : null
        }
      />

      {unavailable ? (
        <WaveBUnavailableBanner featureName="My progress" onRetry={loadMyProgress} />
      ) : loading ? (
        <WaveBLoadingSkeleton label="Loading your progress..." />
      ) : (
        <div className="pb-12">
          <KpiStrip>
            <Kpi label="Courses" value={String(progress?.summary.totalCourses ?? 0)} />
            <Kpi label="Completed" value={String(progress?.summary.completedCourses ?? 0)} />
            <Kpi
              label="Lessons done"
              value={`${progress?.summary.completedLessons ?? 0} / ${progress?.summary.totalLessons ?? 0}`}
            />
            <Kpi
              label="Overall"
              value={`${Math.round(progress?.summary.overallCompletionPct ?? 0)}%`}
            />
          </KpiStrip>

          {errorMsg ? <WaveBErrorNotice message={errorMsg} onRetry={loadMyProgress} /> : null}

          <section className="mx-5 mt-6 space-y-4 md:mx-8" aria-label="Course progress">
            {(progress?.courses ?? []).length === 0 ? (
              <div className="border border-dashed border-rule bg-bone p-8 text-center">
                <BookOpen className="mx-auto h-6 w-6 text-[color:var(--text-secondary)]" aria-hidden />
                <h2 className="mt-3 text-base font-bold text-ink">No published courses yet</h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-[color:var(--text-secondary)]">
                  Once your school leaders publish your courses and lessons, your completion
                  progress will appear here.
                </p>
              </div>
            ) : (
              (progress?.courses ?? []).map((course) => {
                const pct = Math.min(100, Math.max(0, Math.round(course.completionPct)));
                const remaining = Math.max(0, course.totalLessons - course.completedLessons);
                const isExpanded = expandedCourseId === course.courseId;
                const mods = modulesByCourse[course.courseId];

                return (
                  <article key={course.courseId} className="border border-ink bg-white">
                    <div className="p-4 md:p-5 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                            {course.programName}
                          </p>
                          <h2 className="mt-0.5 text-lg font-bold text-ink break-words">
                            {course.courseTitle}
                          </h2>
                        </div>
                        <StatusPill tone={remaining === 0 && course.totalLessons > 0 ? "good" : "quiet"}>
                          {remaining === 0 && course.totalLessons > 0
                            ? "Completed"
                            : `${remaining} remaining`}
                        </StatusPill>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs font-semibold text-ink">
                          <span>
                            {course.completedLessons} of {course.totalLessons} lessons finished
                          </span>
                          <span className="font-mono">{pct}%</span>
                        </div>
                        <div className="mt-1.5 h-2.5 w-full bg-bone-2">
                          <div className="h-full bg-ink" style={{ width: `${pct}%` }} />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => void toggleCourse(course.courseId)}
                        aria-expanded={isExpanded}
                        className="inline-flex min-h-11 items-center gap-2 border border-rule bg-bone px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:border-ink"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                            Hide module breakdown
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                            View module breakdown
                          </>
                        )}
                      </button>
                    </div>

                    {isExpanded ? (
                      <div className="border-t border-rule bg-bone p-4 md:p-5">
                        {loadingCourseId === course.courseId ? (
                          <p className="text-sm text-[color:var(--text-secondary)]">
                            Loading modules...
                          </p>
                        ) : !mods || mods.length === 0 ? (
                          <p className="text-sm text-[color:var(--text-secondary)]">
                            Module details will appear here as lessons are published.
                          </p>
                        ) : (
                          <div className="space-y-4">
                          {(quizzesByCourse[course.courseId]?.length ?? 0) > 0 ? (
                            <div className="space-y-2">
                              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                                Quizzes
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {quizzesByCourse[course.courseId].map((qz) => (
                                  <Link
                                    key={qz.id}
                                    href={`/my-schools/${encodeURIComponent(enrollmentId)}/quizzes/${encodeURIComponent(qz.id)}`}
                                    className="inline-flex min-h-11 items-center border border-ink bg-white px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:bg-bone-2"
                                  >
                                    Open quiz: {qz.title}
                                  </Link>
                                ))}
                              </div>
                            </div>
                          ) : null}
                          <ul className="space-y-2.5">
                            {mods.map((mod, idx) => {
                              const locked = !mod.unlockState.unlocked;
                              const modCompleted = mod.completion?.completedLessons ?? 0;
                              const modTotal = mod.completion?.totalLessons ?? mod.lessons.length;
                              const modPct = mod.completion?.completionPct ?? 0;
                              return (
                                <li
                                  key={mod.id}
                                  className="border border-rule bg-white p-3.5 space-y-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      {locked ? (
                                        <Lock
                                          className="h-4 w-4 text-[color:var(--text-secondary)]"
                                          aria-hidden
                                        />
                                      ) : modPct >= 100 && modTotal > 0 ? (
                                        <CheckCircle2 className="h-4 w-4 text-ink" aria-hidden />
                                      ) : (
                                        <BookOpen
                                          className="h-4 w-4 text-[color:var(--text-secondary)]"
                                          aria-hidden
                                        />
                                      )}
                                      <span className="text-sm font-bold text-ink">
                                        {idx + 1}. {mod.title}
                                      </span>
                                    </div>
                                    <StatusPill
                                      tone={
                                        locked
                                          ? "quiet"
                                          : modPct >= 100 && modTotal > 0
                                            ? "good"
                                            : "warn"
                                      }
                                    >
                                      {locked
                                        ? "Locked until previous finishes"
                                        : `${modCompleted} / ${modTotal} lessons`}
                                    </StatusPill>
                                  </div>

                                  {!locked && mod.lessons.length > 0 ? (
                                    <ul className="space-y-1 pl-6 text-xs text-[color:var(--text-secondary)]">
                                      {mod.lessons.map((lesson) => {
                                        const st = lesson.progress?.status ?? "not_started";
                                        return (
                                          <li
                                            key={lesson.id}
                                            className="flex items-center justify-between gap-2"
                                          >
                                            <span
                                              className={
                                                st === "completed"
                                                  ? "line-through text-[color:var(--text-secondary)]"
                                                  : "text-ink"
                                              }
                                            >
                                              {lesson.title}
                                            </span>
                                            <span className="font-mono text-[10px] uppercase tracking-[0.1em]">
                                              {st === "completed"
                                                ? "Done"
                                                : st === "in_progress"
                                                  ? "In progress"
                                                  : "Up next"}
                                            </span>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </article>
                );
              })
            )}
          </section>
        </div>
      )}
    </div>
  );
}
