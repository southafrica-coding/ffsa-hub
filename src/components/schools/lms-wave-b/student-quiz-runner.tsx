"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Clock, Save, Send } from "lucide-react";
import { Kpi, KpiStrip, Masthead, StatusPill } from "@/components/ffsa";
import {
  WaveBErrorNotice,
  WaveBLoadingSkeleton,
  WaveBUnavailableBanner,
  StudentWaveBNav,
  attemptStatusLabel,
} from "./wave-b-shell";
import {
  getQuizAttemptDetailApi,
  getStudentQuizApi,
  listQuizAttemptsApi,
  saveQuizAttemptAnswersApi,
  startQuizAttemptApi,
  submitQuizAttemptApi,
  type AutoGradeSummary,
  type Quiz,
  type QuizAnswer,
  type QuizAttempt,
  type StudentQuizQuestion,
} from "@/lib/schools/lms-wave-b-client";

export function StudentQuizRunner({
  enrollmentId,
  quizId,
  programLabel = "Classroom",
  initialQuiz,
  initialQuestions,
  initialAttempts,
  initialActiveAttempt,
  initialAnswers,
  initialAttemptDetail,
}: {
  enrollmentId: string;
  quizId: string;
  programLabel?: string;
  initialQuiz?: Quiz;
  initialQuestions?: StudentQuizQuestion[];
  initialAttempts?: QuizAttempt[];
  initialActiveAttempt?: QuizAttempt | null;
  initialAnswers?: QuizAnswer[];
  /** Results view for a finished attempt (used by previews/tests). */
  initialAttemptDetail?: { attempt: QuizAttempt; answers: QuizAnswer[] } | null;
}) {
  const [quiz, setQuiz] = useState<Quiz | null>(initialQuiz ?? null);
  const [questions, setQuestions] = useState<StudentQuizQuestion[]>(initialQuestions ?? []);
  const [attempts, setAttempts] = useState<QuizAttempt[]>(initialAttempts ?? []);
  const [activeAttempt, setActiveAttempt] = useState<QuizAttempt | null>(
    initialAttemptDetail?.attempt ?? initialActiveAttempt ?? null
  );
  const [submittedAnswers, setSubmittedAnswers] = useState<QuizAnswer[]>(
    initialAttemptDetail?.answers ?? initialAnswers ?? []
  );
  const [autoGrade, setAutoGrade] = useState<AutoGradeSummary | null>(null);

  // Local student answer map keyed by questionId
  const [answersMap, setAnswersMap] = useState<Record<string, unknown>>(() => {
    const map: Record<string, unknown> = {};
    for (const a of initialAnswers ?? []) {
      map[a.questionId] = a.answerJson;
    }
    return map;
  });

  const [loading, setLoading] = useState(initialQuiz === undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [timeExpired, setTimeExpired] = useState(false);
  const [pastDeadline, setPastDeadline] = useState(false);
  const autoSubmitForRef = useRef<string | null>(null);

  const loadQuiz = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnavailable(false);
    const [qRes, aRes] = await Promise.all([
      getStudentQuizApi(quizId),
      listQuizAttemptsApi(quizId),
    ]);
    if (!qRes.ok) {
      if (qRes.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(qRes.error.message);
      setLoading(false);
      return;
    }
    setQuiz(qRes.data.quiz);
    setQuestions(qRes.data.questions);

    if (aRes.ok) {
      setAttempts(aRes.data.attempts);
      const inProgress = aRes.data.attempts.find((a) => a.status === "in_progress");
      const latest = inProgress ?? aRes.data.attempts[0] ?? null;
      if (latest) {
        setActiveAttempt(latest);
        const det = await getQuizAttemptDetailApi(quizId, latest.id);
        if (det.ok) {
          setSubmittedAnswers(det.data.answers);
          const nextMap: Record<string, unknown> = {};
          for (const a of det.data.answers) nextMap[a.questionId] = a.answerJson;
          setAnswersMap(nextMap);
        }
      }
    }
    setLoading(false);
  }, [quizId]);

  useEffect(() => {
    if (initialQuiz === undefined) void loadQuiz();
  }, [initialQuiz, loadQuiz]);

  function buildAnswerPayload(): Array<{ questionId: string; answerJson: unknown }> {
    return questions
      .filter((q) => answersMap[q.id] !== undefined)
      .map((q) => ({ questionId: q.id, answerJson: answersMap[q.id] }));
  }

  async function handleStartAttempt() {
    setBusy(true);
    setErrorMsg(null);
    setSavedNotice(null);
    const res = await startQuizAttemptApi(quizId);
    setBusy(false);
    if (!res.ok) {
      if (res.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(res.error.message);
      return;
    }
    setActiveAttempt(res.data);
    setAttempts((prev) => [res.data, ...prev]);
    setAnswersMap({});
    setSubmittedAnswers([]);
    setAutoGrade(null);
  }

  async function handleSaveProgress() {
    if (!activeAttempt || activeAttempt.status !== "in_progress") return;
    const payload = buildAnswerPayload();
    if (payload.length === 0) {
      setErrorMsg("Answer at least one question before saving.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    const res = await saveQuizAttemptAnswersApi(quizId, activeAttempt.id, payload);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setSavedNotice(`Progress saved (${res.data.saved.length} answers).`);
  }

  async function handleSubmitQuiz(auto = false) {
    if (!activeAttempt || activeAttempt.status !== "in_progress") return;
    const deadline =
      quiz?.timeLimitMinutes && activeAttempt.startedAt
        ? Date.parse(activeAttempt.startedAt) + quiz.timeLimitMinutes * 60_000
        : null;
    if (deadline !== null && Date.now() >= deadline) {
      // Past the time limit the server rejects the submit, so don't send it.
      setPastDeadline(true);
      setErrorMsg(null);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    const payload = buildAnswerPayload();
    const res = await submitQuizAttemptApi(
      quizId,
      activeAttempt.id,
      payload.length > 0 ? payload : undefined
    );
    setBusy(false);
    if (!res.ok) {
      const expiredNow = deadline !== null && Date.now() >= deadline;
      if (auto || expiredNow) {
        // Show results if the attempt was submitted some other way.
        const det = await getQuizAttemptDetailApi(quizId, activeAttempt.id);
        if (det.ok && det.data?.attempt && det.data.attempt.status !== "in_progress") {
          setActiveAttempt(det.data.attempt);
          setSubmittedAnswers(det.data.answers);
          return;
        }
      }
      if (expiredNow) {
        setPastDeadline(true);
        setErrorMsg(null);
        return;
      }
      if (auto) setTimeExpired(false); // still before the deadline: let the student submit manually
      setErrorMsg(
        auto
          ? "We couldn't submit your quiz automatically. Tap Submit quiz before the timer reaches 0:00."
          : res.error.message
      );
      return;
    }
    setActiveAttempt(res.data.attempt);
    setAutoGrade(res.data.autoGrade);
    setSubmittedAnswers(res.data.answers);
    setAttempts((prev) =>
      prev.map((a) => (a.id === res.data.attempt.id ? res.data.attempt : a))
    );
    setSavedNotice(auto ? "Time expired. Your quiz was submitted automatically." : "Quiz submitted.");
  }

  function toggleMultiSelect(questionId: string, option: string) {
    setAnswersMap((prev) => {
      const current = Array.isArray(prev[questionId]) ? (prev[questionId] as string[]) : [];
      const exists = current.includes(option);
      return {
        ...prev,
        [questionId]: exists ? current.filter((x) => x !== option) : [...current, option],
      };
    });
  }

  const timeLimitMinutes = quiz?.timeLimitMinutes ?? null;
  const deadlineMs =
    activeAttempt?.status === "in_progress" && timeLimitMinutes
      ? Date.parse(activeAttempt.startedAt) + timeLimitMinutes * 60_000
      : null;
  const remainingMs = deadlineMs !== null ? Math.max(0, deadlineMs - nowMs) : null;
  const timerExpired = deadlineMs !== null && remainingMs === 0;
  const inAutoSubmitWindow =
    deadlineMs !== null && remainingMs !== null && remainingMs > 0 && remainingMs <= AUTO_SUBMIT_BUFFER_MS;

  useEffect(() => {
    if (deadlineMs === null) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [deadlineMs]);

  const submitRef = useRef<(auto: boolean) => Promise<void>>(async () => {});
  submitRef.current = handleSubmitQuiz;

  // Auto-submit inside the 15s safety buffer BEFORE the deadline, so the
  // request reaches the server while now < started_at + time_limit and
  // migration 542's guard accepts it.
  useEffect(() => {
    if (!inAutoSubmitWindow || !activeAttempt || activeAttempt.status !== "in_progress") return;
    if (autoSubmitForRef.current === activeAttempt.id) return;
    autoSubmitForRef.current = activeAttempt.id;
    setTimeExpired(true);
    void submitRef.current(true);
  }, [inAutoSubmitWindow, activeAttempt]);

  const activeAttemptId = activeAttempt?.id ?? null;
  // Only reset the timer flags when the attempt actually changes. This effect
  // also runs on mount and right after the auto-submit effect in the same
  // commit, so clearing unconditionally wiped `timeExpired` while the
  // automatic submit was still in flight (banner hidden, answers unlocked).
  const resetForAttemptRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previousAttemptId = resetForAttemptRef.current;
    resetForAttemptRef.current = activeAttemptId;
    if (previousAttemptId === activeAttemptId) return;
    // The attempt arrived (or changed) and the auto-submit already started for it.
    if (activeAttemptId !== null && autoSubmitForRef.current === activeAttemptId) return;
    setPastDeadline(false);
    setTimeExpired(false);
  }, [activeAttemptId]);

  // Already past the deadline (e.g. the tab was closed and reopened later):
  // never call /submit — lock answering and explain what to do.
  useEffect(() => {
    if (!timerExpired || !activeAttempt || activeAttempt.status !== "in_progress") return;
    setPastDeadline(true);
  }, [timerExpired, activeAttempt]);

  const answersLocked = timeExpired || timerExpired || pastDeadline;

  const canStartNew =
    !activeAttempt ||
    (activeAttempt.status !== "in_progress" &&
      (quiz?.maxAttempts === null ||
        quiz?.maxAttempts === undefined ||
        attempts.length < quiz.maxAttempts));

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
      <Masthead context={`${programLabel} · Quiz`} title={quiz?.title ?? "Quiz"} />
      <StudentWaveBNav enrollmentId={enrollmentId} active="quiz" quizId={quizId} />

      {unavailable ? (
        <WaveBUnavailableBanner featureName="Quizzes" onRetry={loadQuiz} />
      ) : loading ? (
        <WaveBLoadingSkeleton label="Loading quiz..." />
      ) : (
        <div className="pb-12">
          <KpiStrip>
            <Kpi label="Questions" value={String(questions.length)} />
            <Kpi
              label="Passing score"
              value={quiz?.passingScorePct !== null && quiz?.passingScorePct !== undefined ? `${quiz.passingScorePct}%` : "—"}
            />
            <Kpi
              label="Attempts used"
              value={
                quiz?.maxAttempts ? `${attempts.length} / ${quiz.maxAttempts}` : String(attempts.length)
              }
            />
            <Kpi
              label="Time limit"
              value={quiz?.timeLimitMinutes ? `${quiz.timeLimitMinutes} min` : "Untimed"}
            />
          </KpiStrip>

          {errorMsg ? <WaveBErrorNotice message={errorMsg} onRetry={loadQuiz} /> : null}
          {savedNotice ? (
            <div
              role="status"
              className="mx-5 mt-4 border border-ink bg-bone px-4 py-3 text-sm text-ink md:mx-8"
            >
              {savedNotice}
            </div>
          ) : null}

          {quiz?.instructions ? (
            <section className="mx-5 mt-6 border border-rule bg-bone p-4 md:mx-8 md:p-5">
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                Instructions
              </p>
              <p className="mt-1.5 text-sm text-ink">{quiz.instructions}</p>
            </section>
          ) : null}

          {/* Active in-progress quiz runner */}
          {activeAttempt?.status === "in_progress" ? (
            <section className="mx-5 mt-6 space-y-4 md:mx-8" aria-label="Quiz questions">
              {remainingMs !== null ? (
                <div
                  role="timer"
                  aria-live={remainingMs <= 60_000 ? "assertive" : "off"}
                  className={
                    remainingMs <= 60_000
                      ? "flex flex-wrap items-center justify-between gap-2 border border-ink bg-yellow px-4 py-3 text-sm font-semibold text-ink"
                      : "flex flex-wrap items-center justify-between gap-2 border border-rule bg-bone px-4 py-3 text-sm text-ink"
                  }
                >
                  <span className="inline-flex items-center gap-2">
                    <Clock className="h-4 w-4" aria-hidden />
                    {remainingMs === 0 ? "Time expired" : "Time remaining"}
                  </span>
                  <span className="font-mono text-base font-bold tabular-nums">
                    {formatCountdown(remainingMs)}
                  </span>
                </div>
              ) : null}
              {pastDeadline || timerExpired ? (
                <div role="status" className="border border-ink bg-bone px-4 py-3 text-sm text-ink">
                  {TIME_LIMIT_PASSED_MESSAGE}
                </div>
              ) : timeExpired ? (
                <div role="status" className="border border-ink bg-bone px-4 py-3 text-sm text-ink">
                  Time is almost up. Your quiz is being submitted automatically and answers can no
                  longer be changed.
                </div>
              ) : null}
              <fieldset disabled={answersLocked} className="space-y-4 disabled:opacity-70">
              {questions.map((q, idx) => {
                const currentVal = answersMap[q.id];
                const options = Array.isArray(q.optionsJson) ? q.optionsJson.map(String) : [];
                return (
                  <article key={q.id} className="border border-ink bg-white p-4 md:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                        Question {idx + 1} of {questions.length}
                      </span>
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        {q.points} {q.points === 1 ? "point" : "points"}
                      </span>
                    </div>
                    <h2 className="mt-2 text-base font-bold text-ink break-words">{q.prompt}</h2>

                    <div className="mt-3 space-y-2">
                      {q.questionType === "multiple_choice" ? (
                        options.map((opt) => {
                          const checked = currentVal === opt;
                          return (
                            <label
                              key={opt}
                              className={
                                checked
                                  ? "flex min-h-11 cursor-pointer items-center gap-3 border-2 border-ink bg-bone px-3.5 py-2.5 text-sm font-medium text-ink"
                                  : "flex min-h-11 cursor-pointer items-center gap-3 border border-rule bg-white px-3.5 py-2.5 text-sm text-ink hover:border-ink"
                              }
                            >
                              <input
                                type="radio"
                                name={`q-${q.id}`}
                                checked={checked}
                                onChange={() =>
                                  setAnswersMap((prev) => ({ ...prev, [q.id]: opt }))
                                }
                                className="sr-only peer"
                              />
                              <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center border border-ink bg-white peer-checked:bg-ink peer-focus-visible:ring-2 peer-focus-visible:ring-ink" />
                              <span>{opt}</span>
                            </label>
                          );
                        })
                      ) : q.questionType === "multi_select" ? (
                        options.map((opt) => {
                          const selected =
                            Array.isArray(currentVal) && currentVal.includes(opt);
                          return (
                            <label
                              key={opt}
                              className={
                                selected
                                  ? "flex min-h-11 cursor-pointer items-center gap-3 border-2 border-ink bg-bone px-3.5 py-2.5 text-sm font-medium text-ink"
                                  : "flex min-h-11 cursor-pointer items-center gap-3 border border-rule bg-white px-3.5 py-2.5 text-sm text-ink hover:border-ink"
                              }
                            >
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={() => toggleMultiSelect(q.id, opt)}
                                className="sr-only peer"
                              />
                  <span aria-hidden className="inline-flex h-4 w-4 shrink-0 items-center justify-center border border-ink bg-white peer-checked:bg-ink peer-focus-visible:ring-2 peer-focus-visible:ring-ink" />
                              <span>{opt}</span>
                            </label>
                          );
                        })
                      ) : q.questionType === "true_false" ? (
                        <div className="grid grid-cols-2 gap-2.5">
                          {([true, false] as const).map((val) => {
                            const selected = currentVal === val;
                            return (
                              <button
                                key={String(val)}
                                type="button"
                                onClick={() =>
                                  setAnswersMap((prev) => ({ ...prev, [q.id]: val }))
                                }
                                className={
                                  selected
                                    ? "min-h-11 border-2 border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                                    : "min-h-11 border border-rule bg-bone px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:border-ink"
                                }
                              >
                                {val ? "True" : "False"}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <textarea
                          rows={4}
                          value={typeof currentVal === "string" ? currentVal : ""}
                          onChange={(e) =>
                            setAnswersMap((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                          placeholder="Write your answer here..."
                          className="w-full border border-rule bg-bone p-3 text-sm text-ink focus:border-ink focus:outline-none"
                        />
                      )}
                    </div>
                  </article>
                );
              })}

              </fieldset>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between border border-ink bg-bone p-4">
                <button
                  type="button"
                  onClick={handleSaveProgress}
                  disabled={busy || answersLocked}
                  className="inline-flex min-h-11 items-center justify-center gap-2 border border-ink bg-white px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden />
                  Save progress
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmitQuiz(false)}
                  disabled={busy || answersLocked}
                  className="inline-flex min-h-11 items-center justify-center gap-2 border border-ink bg-ink px-5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)] disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden />
                  Submit quiz
                </button>
              </div>
            </section>
          ) : (
            /* Results / Start Screen */
            <section className="mx-5 mt-6 space-y-5 md:mx-8">
              {activeAttempt ? (
                <div className="border border-ink bg-white p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-5 w-5 text-ink" aria-hidden />
                      <h2 className="text-lg font-bold text-ink">
                        Attempt #{activeAttempt.attemptNo} results
                      </h2>
                    </div>
                    <StatusPill
                      tone={
                        activeAttempt.passed === true
                          ? "good"
                          : activeAttempt.passed === false
                            ? "bad"
                            : "warn"
                      }
                    >
                      {activeAttempt.status === "submitted"
                        ? "Awaiting staff review"
                        : activeAttempt.passed === true
                          ? "Passed"
                          : activeAttempt.passed === false
                            ? "Not yet passed"
                            : "Graded"}
                    </StatusPill>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="border border-rule bg-bone p-3">
                      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Score
                      </p>
                      <p className="mt-1 text-xl font-black text-ink">
                        {activeAttempt.scorePoints ?? 0} / {activeAttempt.maxPoints ?? 0}
                      </p>
                    </div>
                    <div className="border border-rule bg-bone p-3">
                      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Percentage
                      </p>
                      <p className="mt-1 text-xl font-black text-ink">
                        {activeAttempt.percentage !== null ? `${activeAttempt.percentage}%` : "—"}
                      </p>
                    </div>
                    <div className="col-span-2 sm:col-span-1 border border-rule bg-bone p-3">
                      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Status
                      </p>
                      <p className="mt-1 text-sm font-semibold text-ink">
                        {autoGrade && autoGrade.pendingManualCount > 0
                          ? `${autoGrade.pendingManualCount} short-answer item(s) waiting on staff review`
                          : activeAttempt.status === "submitted"
                            ? "Short-answer items are awaiting staff review"
                            : "Final grade recorded"}
                      </p>
                    </div>
                  </div>

                  {submittedAnswers.length > 0 ? (
                    <div className="space-y-2 border-t border-rule pt-4">
                      <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                        Question feedback
                      </p>
                      {submittedAnswers.map((ans) => {
                        const q = questions.find((item) => item.id === ans.questionId);
                        return (
                          <div key={ans.id} className="border border-rule bg-bone p-3 text-sm">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-ink">
                                {q?.prompt ?? "Question"}
                              </span>
                              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink">
                                {ans.pointsAwarded !== null
                                  ? `${ans.pointsAwarded} / ${q?.points ?? 1} pts`
                                  : quiz?.showAnswersAfterSubmit === false &&
                                      q?.questionType !== "short_answer"
                                    ? "Recorded"
                                    : "Pending review"}
                              </span>
                            </div>
                            {ans.feedback ? (
                              <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
                                Feedback: {ans.feedback}
                              </p>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {canStartNew ? (
                <div className="border border-ink bg-bone p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-bold text-ink">
                      {attempts.length === 0 ? "Ready to begin?" : "Start another attempt"}
                    </h2>
                    <p className="mt-0.5 text-sm text-[color:var(--text-secondary)]">
                      You can save your answers as you go and submit when ready.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleStartAttempt}
                    disabled={busy}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center border border-ink bg-ink px-5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)] disabled:opacity-50"
                  >
                    {attempts.length === 0 ? "Start quiz" : "New attempt"}
                  </button>
                </div>
              ) : null}

              {/* Attempt History */}
              {attempts.length > 0 ? (
                <div className="border border-rule bg-white">
                  <div className="border-b border-rule bg-bone px-4 py-3">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                      Attempt history
                    </p>
                  </div>
                  <ul className="divide-y divide-rule">
                    {attempts.map((att) => (
                      <li
                        key={att.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                      >
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 text-[color:var(--text-secondary)]" aria-hidden />
                          <span className="font-semibold text-ink">Attempt #{att.attemptNo}</span>
                          <StatusPill
                            tone={
                              att.status === "graded"
                                ? "good"
                                : att.status === "submitted"
                                  ? "warn"
                                  : "quiet"
                            }
                          >
                            {attemptStatusLabel(att.status)}
                          </StatusPill>
                        </div>
                        <span className="font-mono text-xs font-bold text-ink">
                          {att.percentage !== null ? `${att.percentage}%` : "In progress"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

const AUTO_SUBMIT_BUFFER_MS = 15_000;

export const TIME_LIMIT_PASSED_MESSAGE =
  "The time limit for this quiz has passed, so this attempt can no longer be submitted. Please contact your instructor if you need another attempt.";

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
