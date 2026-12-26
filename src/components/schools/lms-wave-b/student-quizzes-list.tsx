"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Masthead } from "@/components/ffsa";
import {
  WaveBErrorNotice,
  WaveBLoadingSkeleton,
  WaveBUnavailableBanner,
  StudentWaveBNav,
} from "./wave-b-shell";
import {
  getMyProgressApi,
  listCourseQuizzesApi,
  type MyProgressSummary,
  type Quiz,
} from "@/lib/schools/lms-wave-b-client";

type CourseQuizzes = { courseId: string; courseTitle: string; quizzes: Quiz[] };

/** Student's Quizzes list: every published quiz across their courses, grouped by course. */
export function StudentQuizzesList({
  enrollmentId,
  programLabel = "My School",
  initialCourses,
}: {
  enrollmentId: string;
  programLabel?: string;
  initialCourses?: CourseQuizzes[];
}) {
  const [courses, setCourses] = useState<CourseQuizzes[] | null>(initialCourses ?? null);
  const [loading, setLoading] = useState(initialCourses === undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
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
    const progress: MyProgressSummary = res.data;
    const loaded = await Promise.all(
      progress.courses.map(async (course) => {
        const q = await listCourseQuizzesApi(course.courseId, { status: "published" });
        return {
          courseId: course.courseId,
          courseTitle: course.courseTitle,
          quizzes: q.ok ? q.data.quizzes : [],
        };
      })
    );
    setCourses(loaded);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (initialCourses === undefined) void load();
  }, [initialCourses, load]);

  const total = (courses ?? []).reduce((sum, c) => sum + c.quizzes.length, 0);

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
      <Masthead context={`${programLabel} · Classroom`} title="Quizzes" />
      <StudentWaveBNav enrollmentId={enrollmentId} active="quiz" />

      {unavailable ? (
        <WaveBUnavailableBanner featureName="Quizzes" onRetry={load} />
      ) : loading ? (
        <WaveBLoadingSkeleton label="Loading your quizzes..." />
      ) : (
        <div className="px-5 py-6 md:px-8">
          {errorMsg ? <WaveBErrorNotice message={errorMsg} onRetry={load} /> : null}
          {total === 0 ? (
            <div className="border border-ink bg-white p-6">
              <p className="text-[15px] font-semibold">No quizzes yet</p>
              <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                When your teachers publish a quiz, it will show up here.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {(courses ?? [])
                .filter((c) => c.quizzes.length > 0)
                .map((course) => (
                  <section key={course.courseId} aria-label={course.courseTitle}>
                    <h2 className="border-b border-rule pb-2 text-[17px] font-semibold text-ink">
                      {course.courseTitle}
                    </h2>
                    <ul className="mt-3 space-y-3">
                      {course.quizzes.map((quiz) => (
                        <li key={quiz.id}>
                          <Link
                            href={`/my-schools/${encodeURIComponent(enrollmentId)}/quizzes/${encodeURIComponent(quiz.id)}`}
                            className="flex min-h-14 items-center justify-between gap-3 border border-ink bg-white px-4 py-3 hover:bg-bone"
                          >
                            <span className="min-w-0">
                              <span className="block break-words text-[15px] font-semibold text-ink">{quiz.title}</span>
                              <span className="mt-0.5 block text-xs text-[color:var(--text-secondary)]">
                                {quiz.timeLimitMinutes ? `${quiz.timeLimitMinutes} min time limit` : "No time limit"}
                                {quiz.maxAttempts ? ` · ${quiz.maxAttempts} ${quiz.maxAttempts === 1 ? "attempt" : "attempts"}` : ""}
                              </span>
                            </span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--text-secondary)]" aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
