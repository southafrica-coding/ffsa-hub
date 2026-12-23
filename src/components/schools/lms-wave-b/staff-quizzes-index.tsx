"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ClipboardCheck, Plus, Trash2 } from "lucide-react";
import { Kpi, KpiStrip, StatusPill } from "@/components/ffsa";
import {
  CourseWaveBHeader,
  WaveBErrorNotice,
  WaveBLoadingSkeleton,
  WaveBUnavailableBanner,
} from "./wave-b-shell";
import {
  createCourseQuizApi,
  deleteQuizApi,
  listCourseQuizzesApi,
  type Quiz,
  type QuizStatus,
} from "@/lib/schools/lms-wave-b-client";

const STATUS_TONE: Record<QuizStatus, "good" | "quiet" | "warn"> = {
  published: "good",
  draft: "quiet",
  archived: "warn",
};

export function StaffQuizzesIndex({
  slug,
  courseId,
  courseTitle = "Course quizzes",
  initialQuizzes,
}: {
  slug: string;
  courseId: string;
  courseTitle?: string;
  initialQuizzes?: Quiz[];
}) {
  const [quizzes, setQuizzes] = useState<Quiz[]>(initialQuizzes ?? []);
  const [loading, setLoading] = useState(initialQuizzes === undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | QuizStatus>("all");
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState(false);

  // Create form state
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [passingScorePct, setPassingScorePct] = useState("70");
  const [timeLimitMinutes, setTimeLimitMinutes] = useState("");
  const [maxAttempts, setMaxAttempts] = useState("2");
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [showAnswersAfterSubmit, setShowAnswersAfterSubmit] = useState(false);

  const loadQuizzes = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnavailable(false);
    const res = await listCourseQuizzesApi(courseId);
    if (!res.ok) {
      if (res.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(res.error.message);
      setLoading(false);
      return;
    }
    setQuizzes(res.data.quizzes);
    setLoading(false);
  }, [courseId]);

  useEffect(() => {
    if (initialQuizzes === undefined) void loadQuizzes();
  }, [initialQuizzes, loadQuizzes]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setErrorMsg("Enter a quiz title.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    const res = await createCourseQuizApi(courseId, {
      title: trimmed,
      instructions: instructions.trim() || null,
      status: "draft",
      passingScorePct: passingScorePct.trim() ? Number(passingScorePct) : null,
      timeLimitMinutes: timeLimitMinutes.trim() ? Number(timeLimitMinutes) : null,
      maxAttempts: maxAttempts.trim() ? Number(maxAttempts) : null,
      shuffleQuestions,
      showAnswersAfterSubmit,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(res.error.message);
      return;
    }
    setQuizzes((prev) => [res.data, ...prev]);
    setTitle("");
    setInstructions("");
    setShowCreate(false);
  }

  async function handleDelete(quiz: Quiz) {
    setBusy(true);
    setErrorMsg(null);
    const res = await deleteQuizApi(quiz.id);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setQuizzes((prev) => prev.filter((q) => q.id !== quiz.id));
  }

  const visible = filter === "all" ? quizzes : quizzes.filter((q) => q.status === filter);
  const publishedCount = quizzes.filter((q) => q.status === "published").length;
  const draftCount = quizzes.filter((q) => q.status === "draft").length;

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <CourseWaveBHeader
        slug={slug}
        courseId={courseId}
        active="quizzes"
        context="Training · Quizzes"
        title={courseTitle}
        actions={
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {showCreate ? "Close form" : "New quiz"}
          </button>
        }
      />

      {unavailable ? (
        <WaveBUnavailableBanner featureName="Quizzes" onRetry={loadQuizzes} />
      ) : loading ? (
        <WaveBLoadingSkeleton label="Loading course quizzes..." />
      ) : (
        <div className="pb-12">
          <KpiStrip>
            <Kpi label="Total quizzes" value={String(quizzes.length)} />
            <Kpi label="Published" value={String(publishedCount)} />
            <Kpi label="Drafts" value={String(draftCount)} />
          </KpiStrip>

          {errorMsg ? <WaveBErrorNotice message={errorMsg} onRetry={loadQuizzes} /> : null}

          {showCreate ? (
            <form
              onSubmit={handleCreate}
              className="mx-5 mt-6 space-y-4 border border-ink bg-white p-5 md:mx-8"
            >
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                  Create draft quiz
                </p>
                <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                  New quizzes start as drafts. Add questions and an answer key inside the quiz
                  builder before publishing to students.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                    Quiz title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Week 2 · Scripture Check-in"
                    className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                    Instructions for students
                  </label>
                  <textarea
                    rows={3}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="Explain what the quiz covers and whether notes are allowed..."
                    className="mt-1 w-full border border-rule bg-bone p-3 text-sm text-ink"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                    Passing score (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={passingScorePct}
                    onChange={(e) => setPassingScorePct(e.target.value)}
                    className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                    Max attempts (leave blank for unlimited)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={maxAttempts}
                    onChange={(e) => setMaxAttempts(e.target.value)}
                    className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                    Time limit in minutes (optional)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={timeLimitMinutes}
                    onChange={(e) => setTimeLimitMinutes(e.target.value)}
                    placeholder="No limit"
                    className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                  />
                </div>
                <div className="flex flex-col justify-center gap-1">
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={(e) => setShuffleQuestions(e.target.checked)}
                      className="sr-only peer"
                    />
                  <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center border border-ink bg-white peer-checked:bg-ink peer-focus-visible:ring-2 peer-focus-visible:ring-ink" />
                    <span>Shuffle question order</span>
                  </label>
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={showAnswersAfterSubmit}
                      onChange={(e) => setShowAnswersAfterSubmit(e.target.checked)}
                      className="sr-only peer"
                    />
                  <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center border border-ink bg-white peer-checked:bg-ink peer-focus-visible:ring-2 peer-focus-visible:ring-ink" />
                    <span>Show grading feedback after submission</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-11 items-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                >
                  Create draft quiz
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="inline-flex min-h-11 items-center border border-rule bg-white px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : null}

          {/* Filter pills */}
          <div className="mx-5 mt-6 flex flex-wrap gap-1.5 md:mx-8">
            {(["all", "published", "draft", "archived"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilter(st)}
                className={
                  filter === st
                    ? "inline-flex min-h-11 items-center border border-ink bg-ink px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                    : "inline-flex min-h-11 items-center border border-rule bg-bone px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:border-ink"
                }
              >
                {st === "all" ? "All" : st}
              </button>
            ))}
          </div>

          {/* Quizzes list */}
          <section className="mx-5 mt-4 space-y-3 md:mx-8">
            {visible.length === 0 ? (
              <div className="border border-dashed border-rule bg-bone p-8 text-center">
                <ClipboardCheck
                  className="mx-auto h-6 w-6 text-[color:var(--text-secondary)]"
                  aria-hidden
                />
                <h2 className="mt-3 text-base font-bold text-ink">No quizzes in this view</h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-[color:var(--text-secondary)]">
                  Create a quiz to add multiple-choice, true/false, or short-answer questions with
                  automatic and staff grading.
                </p>
              </div>
            ) : (
              visible.map((quiz) => (
                <article
                  key={quiz.id}
                  className="flex flex-col gap-3 border border-ink bg-white p-4 sm:flex-row sm:items-center sm:justify-between md:p-5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone={STATUS_TONE[quiz.status]}>{quiz.status}</StatusPill>
                      {quiz.passingScorePct !== null ? (
                        <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                          Pass {quiz.passingScorePct}%
                        </span>
                      ) : null}
                      {quiz.maxAttempts !== null ? (
                        <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                          Max {quiz.maxAttempts}{" "}
                          {quiz.maxAttempts === 1 ? "attempt" : "attempts"}
                        </span>
                      ) : null}
                      {quiz.timeLimitMinutes !== null ? (
                        <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                          {quiz.timeLimitMinutes} min
                        </span>
                      ) : null}
                    </div>
                    <h2 className="text-base font-bold text-ink break-words">{quiz.title}</h2>
                    {quiz.instructions ? (
                      <p className="line-clamp-2 text-sm text-[color:var(--text-secondary)]">
                        {quiz.instructions}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/departments/${encodeURIComponent(slug)}/lms/courses/${encodeURIComponent(courseId)}/quizzes/${encodeURIComponent(quiz.id)}`}
                      className="inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)]"
                    >
                      Open builder &amp; grader
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleDelete(quiz)}
                      disabled={busy}
                      aria-label={`Delete ${quiz.title}`}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-destructive hover:border-destructive"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </article>
              ))
            )}
          </section>
        </div>
      )}
    </div>
  );
}
