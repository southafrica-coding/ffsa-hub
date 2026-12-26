"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, Plus, ShieldCheck } from "lucide-react";
import { Kpi, KpiStrip, StatusPill } from "@/components/ffsa";
import {
  CourseWaveBHeader,
  WaveBErrorNotice,
  WaveBLoadingSkeleton,
  WaveBUnavailableBanner,
  ConfirmDeleteButton,
  attemptStatusLabel,
} from "./wave-b-shell";
import {
  createQuizQuestionApi,
  deleteQuizQuestionApi,
  getQuizAttemptDetailApi,
  getStaffQuizApi,
  gradeQuizAttemptApi,
  listQuizAttemptsApi,
  reorderQuizQuestionsApi,
  updateQuizApi,
  updateQuizQuestionApi,
  type Quiz,
  type QuizAnswer,
  type QuizAttempt,
  type QuizQuestionType,
  type QuizStatus,
  type StaffQuizQuestion,
} from "@/lib/schools/lms-wave-b-client";

const QUESTION_TYPE_LABELS: Record<QuizQuestionType, string> = {
  multiple_choice: "Multiple choice (single answer)",
  multi_select: "Multi-select (check all that apply)",
  true_false: "True / False",
  short_answer: "Short answer (staff graded)",
};

function formatAnswerDisplay(answerJson: unknown): string {
  if (answerJson === null || answerJson === undefined) return "No answer provided";
  if (typeof answerJson === "string") return answerJson.trim() || "No answer provided";
  if (typeof answerJson === "boolean") return answerJson ? "True" : "False";
  if (Array.isArray(answerJson)) return answerJson.map(String).join(", ") || "None selected";
  if (typeof answerJson === "object") {
    const obj = answerJson as Record<string, unknown>;
    if ("value" in obj) return formatAnswerDisplay(obj.value);
    if ("selected" in obj) return formatAnswerDisplay(obj.selected);
    if ("text" in obj) return formatAnswerDisplay(obj.text);
  }
  return JSON.stringify(answerJson);
}

export function StaffQuizDetail({
  slug,
  courseId,
  quizId,
  initialQuiz,
  initialQuestions,
  initialAttempts,
  initialAttemptDetail,
  initialTab = "questions",
}: {
  slug: string;
  courseId: string;
  quizId: string;
  initialQuiz?: Quiz;
  initialQuestions?: StaffQuizQuestion[];
  initialAttempts?: QuizAttempt[];
  initialAttemptDetail?: { attempt: QuizAttempt; answers: QuizAnswer[] } | null;
  initialTab?: "questions" | "grading";
}) {
  const [tab, setTab] = useState<"questions" | "grading">(initialTab);
  const [quiz, setQuiz] = useState<Quiz | null>(initialQuiz ?? null);
  const [questions, setQuestions] = useState<StaffQuizQuestion[]>(initialQuestions ?? []);
  const [attempts, setAttempts] = useState<QuizAttempt[]>(initialAttempts ?? []);
  const [needsGradingOnly, setNeedsGradingOnly] = useState(false);

  const [loading, setLoading] = useState(initialQuiz === undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Quiz settings edit state
  const [quizTitle, setQuizTitle] = useState(initialQuiz?.title ?? "");
  const [quizInstructions, setQuizInstructions] = useState(initialQuiz?.instructions ?? "");
  const [quizStatus, setQuizStatus] = useState<QuizStatus>(initialQuiz?.status ?? "draft");
  const [passingScore, setPassingScore] = useState(
    initialQuiz?.passingScorePct !== null && initialQuiz?.passingScorePct !== undefined
      ? String(initialQuiz.passingScorePct)
      : ""
  );

  // Add / edit question state
  const [editingQId, setEditingQId] = useState<string | null>(null);
  const [qType, setQType] = useState<QuizQuestionType>("multiple_choice");
  const [qPrompt, setQPrompt] = useState("");
  const [qOptionsText, setQOptionsText] = useState("Option A\nOption B\nOption C");
  const [qPoints, setQPoints] = useState("1");
  const [qCorrectRaw, setQCorrectRaw] = useState("Option A");
  const [qExplanation, setQExplanation] = useState("");

  // Grading workspace state
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    initialAttempts?.[0]?.id ?? null
  );
  const [attemptDetail, setAttemptDetail] = useState<{
    attempt: QuizAttempt;
    answers: QuizAnswer[];
  } | null>(initialAttemptDetail ?? null);
  const [gradeDrafts, setGradeDrafts] = useState<
    Record<string, { pointsAwarded: string; feedback: string }>
  >({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnavailable(false);
    const [qRes, aRes] = await Promise.all([
      getStaffQuizApi(quizId),
      listQuizAttemptsApi(quizId, needsGradingOnly ? { needsGrading: true } : undefined),
    ]);
    if (!qRes.ok) {
      if (qRes.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(qRes.error.message);
      setLoading(false);
      return;
    }
    setQuiz(qRes.data.quiz);
    setQuestions(qRes.data.questions);
    setQuizTitle(qRes.data.quiz.title);
    setQuizInstructions(qRes.data.quiz.instructions ?? "");
    setQuizStatus(qRes.data.quiz.status);
    setPassingScore(
      qRes.data.quiz.passingScorePct !== null ? String(qRes.data.quiz.passingScorePct) : ""
    );
    if (aRes.ok) {
      setAttempts(aRes.data.attempts);
    }
    setLoading(false);
  }, [quizId, needsGradingOnly]);

  useEffect(() => {
    if (initialQuiz === undefined) void loadAll();
  }, [initialQuiz, loadAll]);

  const loadAttemptDetail = useCallback(
    async (attemptId: string) => {
      setSelectedAttemptId(attemptId);
      setErrorMsg(null);
      const res = await getQuizAttemptDetailApi(quizId, attemptId);
      if (!res.ok) {
        setErrorMsg(res.error.message);
        return;
      }
      setAttemptDetail(res.data);
      const nextDrafts: Record<string, { pointsAwarded: string; feedback: string }> = {};
      for (const ans of res.data.answers) {
        nextDrafts[ans.questionId] = {
          pointsAwarded: ans.pointsAwarded !== null ? String(ans.pointsAwarded) : "0",
          feedback: ans.feedback ?? "",
        };
      }
      setGradeDrafts(nextDrafts);
    },
    [quizId]
  );

  useEffect(() => {
    if (tab === "grading" && selectedAttemptId && !attemptDetail && initialQuiz === undefined) {
      void loadAttemptDetail(selectedAttemptId);
    }
  }, [tab, selectedAttemptId, attemptDetail, initialQuiz, loadAttemptDetail]);

  async function handleSaveQuizSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!quizTitle.trim()) {
      setErrorMsg("Quiz title cannot be blank.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const res = await updateQuizApi(quizId, {
      title: quizTitle.trim(),
      instructions: quizInstructions.trim() || null,
      status: quizStatus,
      passingScorePct: passingScore.trim() ? Number(passingScore) : null,
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setQuiz(res.data);
    setNotice(`Saved quiz settings (${res.data.status}).`);
  }

  function parseCorrectAnswerForType(type: QuizQuestionType, raw: string): unknown {
    if (type === "true_false") return raw.trim().toLowerCase() === "true";
    if (type === "multi_select") {
      return raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return raw.trim();
  }

  function resetQuestionForm() {
    setEditingQId(null);
    setQType("multiple_choice");
    setQPrompt("");
    setQOptionsText("Option A\nOption B\nOption C");
    setQPoints("1");
    setQCorrectRaw("Option A");
    setQExplanation("");
  }

  function startEditQuestion(q: StaffQuizQuestion) {
    setEditingQId(q.id);
    setQType(q.questionType);
    setQPrompt(q.prompt);
    setQOptionsText(Array.isArray(q.optionsJson) ? q.optionsJson.map(String).join("\n") : "");
    setQPoints(String(q.points));
    const keyVal = q.answerKey?.correctAnswerJson;
    if (Array.isArray(keyVal)) setQCorrectRaw(keyVal.map(String).join(", "));
    else if (typeof keyVal === "boolean") setQCorrectRaw(keyVal ? "true" : "false");
    else setQCorrectRaw(keyVal !== undefined && keyVal !== null ? String(keyVal) : "");
    setQExplanation(q.answerKey?.explanation ?? "");
  }

  async function handleSaveQuestion(e: React.FormEvent) {
    e.preventDefault();
    if (!qPrompt.trim()) {
      setErrorMsg("Enter a question prompt.");
      return;
    }
    const pts = Number(qPoints);
    if (!Number.isFinite(pts) || pts <= 0) {
      setErrorMsg("Points must be a positive number.");
      return;
    }
    const options =
      qType === "multiple_choice" || qType === "multi_select"
        ? qOptionsText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
        : null;
    if ((qType === "multiple_choice" || qType === "multi_select") && (!options || options.length < 2)) {
      setErrorMsg("Enter at least 2 options (one per line).");
      return;
    }

    const payload = {
      questionType: qType,
      prompt: qPrompt.trim(),
      optionsJson: options,
      points: pts,
      ...(qType !== "short_answer" || qCorrectRaw.trim()
        ? { correctAnswerJson: parseCorrectAnswerForType(qType, qCorrectRaw) }
        : {}),
      explanation: qExplanation.trim() || null,
    };

    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    if (editingQId) {
      const res = await updateQuizQuestionApi(quizId, editingQId, payload);
      setBusy(false);
      if (!res.ok) {
        setErrorMsg(res.error.message);
        return;
      }
      setQuestions((prev) => prev.map((q) => (q.id === editingQId ? res.data : q)));
      resetQuestionForm();
      setNotice("Updated question.");
      return;
    }

    const res = await createQuizQuestionApi(quizId, payload);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setQuestions((prev) => [...prev, res.data]);
    resetQuestionForm();
    setNotice("Added question to quiz.");
  }

  async function handleDeleteQuestion(questionId: string) {
    setBusy(true);
    setErrorMsg(null);
    const res = await deleteQuizQuestionApi(quizId, questionId);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setQuestions((prev) => prev.filter((q) => q.id !== questionId));
  }

  async function handleMoveQuestion(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= questions.length) return;
    const next = [...questions];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setBusy(true);
    const res = await reorderQuizQuestionsApi(
      quizId,
      next.map((q) => q.id)
    );
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setQuestions(next.map((q, i) => ({ ...q, sortOrder: i })));
  }

  // S5: include every answered question PLUS every short-answer question (even when left blank).
  const graderRows = attemptDetail
    ? (() => {
        const answerByQ = new Map(attemptDetail.answers.map((a) => [a.questionId, a]));
        const seen = new Set<string>();
        const rows: Array<{ questionId: string; question: StaffQuizQuestion | undefined; answer: QuizAnswer | null }> = [];
        for (const q of questions) {
          const ans = answerByQ.get(q.id) ?? null;
          if (ans || q.questionType === "short_answer") {
            rows.push({ questionId: q.id, question: q, answer: ans });
            seen.add(q.id);
          }
        }
        for (const ans of attemptDetail.answers) {
          if (!seen.has(ans.questionId)) {
            rows.push({ questionId: ans.questionId, question: undefined, answer: ans });
          }
        }
        return rows;
      })()
    : [];

  async function handleGradeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!attemptDetail) return;
    const grades = graderRows.map(({ questionId, question, answer }) => {
      const draft = gradeDrafts[questionId];
      const maxPts = question?.points ?? 1;
      const fallbackPts = answer?.pointsAwarded ?? 0;
      const awarded = Math.max(
        0,
        Math.min(maxPts, Number(draft?.pointsAwarded ?? fallbackPts) || 0)
      );
      return {
        questionId,
        pointsAwarded: awarded,
        isCorrect: awarded >= maxPts,
        feedback: draft?.feedback?.trim() || null,
      };
    });

    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    const res = await gradeQuizAttemptApi(quizId, attemptDetail.attempt.id, {
      grades,
      finalize: true,
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error.message);
      return;
    }
    setAttemptDetail(res.data);
    // Finalizing always grades the attempt; reflect it at once so the "Needs grading"
    // count and the student list update without a reload, even if the response
    // still reports the old status.
    const gradedAttempt =
      res.data.attempt.status === "submitted" ? { ...res.data.attempt, status: "graded" as const } : res.data.attempt;
    setAttempts((prev) =>
      prev.map((a) => (a.id === gradedAttempt.id ? { ...a, ...gradedAttempt } : a))
    );
    setNotice("Saved grades and finalized student score.");
  }

  const totalPoints = questions.reduce((sum, q) => sum + q.points, 0);
  const pendingCount = attempts.filter((a) => a.status === "submitted").length;

  return (
    <div className="ffsa-screen">
      <CourseWaveBHeader
        slug={slug}
        courseId={courseId}
        active="quizzes"
        context="Training · Quiz builder & grader"
        title={quiz?.title ?? "Quiz"}
        actions={
          <Link
            href={`/departments/${encodeURIComponent(slug)}/lms/courses/${encodeURIComponent(courseId)}/quizzes`}
            className="inline-flex min-h-11 items-center gap-1.5 border border-ink bg-bone px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            All quizzes
          </Link>
        }
      />

      {unavailable ? (
        <WaveBUnavailableBanner featureName="Quiz builder" onRetry={loadAll} />
      ) : loading ? (
        <WaveBLoadingSkeleton label="Loading quiz builder..." />
      ) : (
        <div className="pb-12">
          <KpiStrip>
            <Kpi label="Questions" value={String(questions.length)} />
            <Kpi label="Total points" value={String(totalPoints)} />
            <Kpi label="Attempts" value={String(attempts.length)} />
            <Kpi label="Needs grading" value={String(pendingCount)} />
          </KpiStrip>

          {errorMsg ? <WaveBErrorNotice message={errorMsg} onRetry={loadAll} /> : null}
          {notice ? (
            <div
              role="status"
              className="mx-5 mt-4 border border-ink bg-bone px-4 py-3 text-sm text-ink md:mx-8"
            >
              {notice}
            </div>
          ) : null}

          {/* Sub-tabs */}
          <div className="mx-5 mt-6 flex flex-wrap gap-2 md:mx-8">
            <button
              type="button"
              onClick={() => setTab("questions")}
              className={
                tab === "questions"
                  ? "inline-flex min-h-11 items-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  : "inline-flex min-h-11 items-center border border-rule bg-bone px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:border-ink"
              }
            >
              Questions &amp; settings ({questions.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("grading")}
              className={
                tab === "grading"
                  ? "inline-flex min-h-11 items-center gap-2 border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  : "inline-flex min-h-11 items-center gap-2 border border-rule bg-bone px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:border-ink"
              }
            >
              <span>Attempts &amp; grading</span>
              {pendingCount > 0 ? (
                <span className="bg-yellow px-1.5 py-0.5 text-[9px] text-ink">{pendingCount}</span>
              ) : null}
            </button>
          </div>

          {tab === "questions" ? (
            <div className="mx-5 mt-6 grid gap-6 lg:grid-cols-12 md:mx-8">
              {/* Left: Settings & Question Editor */}
              <div className="space-y-6 lg:col-span-5">
                <form
                  onSubmit={handleSaveQuizSettings}
                  className="space-y-3 border border-ink bg-white p-4 md:p-5"
                >
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                    Quiz settings
                  </p>
                  <div>
                    <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                      Title
                    </label>
                    <input
                      type="text"
                      value={quizTitle}
                      onChange={(e) => setQuizTitle(e.target.value)}
                      className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                      Instructions
                    </label>
                    <textarea
                      rows={2}
                      value={quizInstructions}
                      onChange={(e) => setQuizInstructions(e.target.value)}
                      className="mt-1 w-full border border-rule bg-bone p-3 text-sm text-ink"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Status
                      </label>
                      <select
                        value={quizStatus}
                        onChange={(e) => setQuizStatus(e.target.value as QuizStatus)}
                        className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                      >
                        <option value="draft">Draft</option>
                        <option value="published">Published</option>
                        <option value="archived">Archived</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Passing %
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={passingScore}
                        onChange={(e) => setPassingScore(e.target.value)}
                        className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex min-h-11 w-full items-center justify-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  >
                    Save quiz settings
                  </button>
                </form>

                {/* Add / Edit Question Form */}
                <form
                  onSubmit={handleSaveQuestion}
                  className="space-y-3 border border-ink bg-white p-4 md:p-5"
                >
                  <div className="flex items-center justify-between">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                      {editingQId ? "Edit question" : "Add question"}
                    </p>
                    <span className="inline-flex items-center gap-1 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                      Staff answer key
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Question type
                      </label>
                      <select
                        value={qType}
                        onChange={(e) => setQType(e.target.value as QuizQuestionType)}
                        className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                      >
                        {(Object.keys(QUESTION_TYPE_LABELS) as QuizQuestionType[]).map((t) => (
                          <option key={t} value={t}>
                            {QUESTION_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Points
                      </label>
                      <input
                        type="number"
                        min={1}
                        step="0.5"
                        value={qPoints}
                        onChange={(e) => setQPoints(e.target.value)}
                        className="mt-1 min-h-11 w-full border border-rule bg-bone px-3 py-2 text-sm text-ink"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                      Question prompt
                    </label>
                    <textarea
                      rows={3}
                      value={qPrompt}
                      onChange={(e) => setQPrompt(e.target.value)}
                      placeholder="Write the question students will see..."
                      className="mt-1 w-full border border-rule bg-bone p-3 text-sm text-ink"
                    />
                  </div>

                  {qType === "multiple_choice" || qType === "multi_select" ? (
                    <div>
                      <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Answer choices (one per line)
                      </label>
                      <textarea
                        rows={3}
                        value={qOptionsText}
                        onChange={(e) => setQOptionsText(e.target.value)}
                        className="mt-1 w-full border border-rule bg-bone p-3 text-sm text-ink"
                      />
                    </div>
                  ) : null}

                  <div className="border border-rule bg-bone p-3 space-y-2.5">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink">
                      Staff-only answer key (hidden from students)
                    </p>
                    {qType === "true_false" ? (
                      <select
                        value={qCorrectRaw === "false" ? "false" : "true"}
                        onChange={(e) => setQCorrectRaw(e.target.value)}
                        className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                      >
                        <option value="true">True</option>
                        <option value="false">False</option>
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={qCorrectRaw}
                        onChange={(e) => setQCorrectRaw(e.target.value)}
                        placeholder={
                          qType === "multi_select"
                            ? "Correct options separated by commas (e.g. Option A, Option C)"
                            : qType === "short_answer"
                              ? "Optional grading rubric / sample answer for staff"
                              : "Exact matching option text (e.g. Option A)"
                        }
                        className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                      />
                    )}
                    <input
                      type="text"
                      value={qExplanation}
                      onChange={(e) => setQExplanation(e.target.value)}
                      placeholder="Optional explanation or grading note"
                      className="min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex min-h-11 items-center gap-1.5 border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                      {editingQId ? "Update question" : "Add question"}
                    </button>
                    {editingQId ? (
                      <button
                        type="button"
                        onClick={resetQuestionForm}
                        className="inline-flex min-h-11 items-center border border-rule bg-white px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink"
                      >
                        Cancel edit
                      </button>
                    ) : null}
                  </div>
                </form>
              </div>

              {/* Right: Questions list */}
              <div className="space-y-3 lg:col-span-7">
                {questions.length === 0 ? (
                  <div className="border border-dashed border-rule bg-bone p-8 text-center">
                    <h2 className="text-base font-bold text-ink">No questions yet</h2>
                    <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                      Add your first question on the left. Multiple-choice, multi-select, and
                      true/false questions auto-grade on submission; short answers queue for staff
                      review.
                    </p>
                  </div>
                ) : (
                  questions.map((q, idx) => (
                    <article key={q.id} className="border border-ink bg-white p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="border border-rule bg-bone px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink">
                              Q{idx + 1}
                            </span>
                            <StatusPill tone="quiet">
                              {QUESTION_TYPE_LABELS[q.questionType]}
                            </StatusPill>
                            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                              {q.points} {q.points === 1 ? "pt" : "pts"}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-ink break-words">{q.prompt}</p>
                          {Array.isArray(q.optionsJson) && q.optionsJson.length > 0 ? (
                            <ul className="list-disc pl-5 text-xs text-[color:var(--text-secondary)]">
                              {q.optionsJson.map((opt, oi) => (
                                <li key={oi}>{String(opt)}</li>
                              ))}
                            </ul>
                          ) : null}
                          {q.answerKey ? (
                            <p className="bg-bone px-2.5 py-1.5 text-xs text-ink">
                              <strong className="font-mono text-[10px] uppercase tracking-[0.1em]">
                                Staff key:
                              </strong>{" "}
                              {formatAnswerDisplay(q.answerKey.correctAnswerJson)}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleMoveQuestion(idx, -1)}
                            disabled={idx === 0 || busy}
                            aria-label={`Move question ${idx + 1} up`}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink disabled:opacity-40"
                          >
                            <ArrowUp className="h-4 w-4" aria-hidden />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveQuestion(idx, 1)}
                            disabled={idx === questions.length - 1 || busy}
                            aria-label={`Move question ${idx + 1} down`}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-ink disabled:opacity-40"
                          >
                            <ArrowDown className="h-4 w-4" aria-hidden />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditQuestion(q)}
                            className="inline-flex min-h-11 items-center border border-rule bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink"
                          >
                            Edit
                          </button>
                          <ConfirmDeleteButton
                            label={`Delete question ${idx + 1}`}
                            disabled={busy}
                            onConfirm={() => handleDeleteQuestion(q.id)}
                          />
                        </div>
                      </div>
                    </article>
                  ))
                )}
              </div>
            </div>
          ) : (
            /* Attempts & Short-Answer Grading Tab */
            <div className="mx-5 mt-6 grid gap-6 lg:grid-cols-12 md:mx-8">
              {/* Desktop: the student list stays in view and scrolls on its own while
                  scoring short answers on the right. Mobile keeps the plain stacked list. */}
              <div
                className="space-y-3 lg:col-span-5 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto lg:pr-1"
                data-testid="attempts-student-list"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                    Student attempts
                  </p>
                  <button
                    type="button"
                    onClick={() => setNeedsGradingOnly((v) => !v)}
                    className="inline-flex min-h-11 items-center border border-ink bg-bone px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink"
                  >
                    {needsGradingOnly ? "Showing: Needs grading" : "Showing: All attempts"}
                  </button>
                </div>

                {attempts.length === 0 ? (
                  <div className="border border-dashed border-rule bg-bone p-6 text-center text-sm text-[color:var(--text-secondary)]">
                    No student attempts match this filter yet.
                  </div>
                ) : (
                  attempts.map((att) => {
                    const selected = selectedAttemptId === att.id;
                    return (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => void loadAttemptDetail(att.id)}
                        className={
                          selected
                            ? "block w-full border-2 border-ink bg-bone p-4 text-left"
                            : "block w-full border border-rule bg-white p-4 text-left hover:border-ink"
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-ink">
                            {att.student?.displayName ?? "Student"}
                          </span>
                          <StatusPill
                            tone={
                              att.status === "graded"
                                ? "good"
                                : att.status === "submitted"
                                  ? "warn"
                                  : "quiet"
                            }
                          >
                            {att.status === "submitted" ? "Needs grading" : attemptStatusLabel(att.status)}
                          </StatusPill>
                        </div>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                          Attempt #{att.attemptNo}
                          {att.percentage !== null ? ` · ${att.percentage}%` : ""}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="lg:col-span-7">
                {!attemptDetail ? (
                  <div className="border border-dashed border-rule bg-bone p-8 text-center">
                    <CheckCircle2
                      className="mx-auto h-6 w-6 text-[color:var(--text-secondary)]"
                      aria-hidden
                    />
                    <h2 className="mt-2 text-base font-bold text-ink">Select an attempt to grade</h2>
                    <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                      Choose a student attempt on the left to review auto-graded items and score
                      short-answer responses.
                    </p>
                  </div>
                ) : (
                  <form
                    onSubmit={handleGradeSubmit}
                    className="space-y-4 border border-ink bg-white p-4 md:p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3">
                      <div>
                        <h2 className="text-base font-bold text-ink">
                          {attemptDetail.attempt.student?.displayName ?? "Student"} · Attempt #
                          {attemptDetail.attempt.attemptNo}
                        </h2>
                        <p className="text-xs text-[color:var(--text-secondary)]">
                          Current score: {attemptDetail.attempt.scorePoints ?? 0} /{" "}
                          {attemptDetail.attempt.maxPoints ?? totalPoints}
                        </p>
                      </div>
                      <StatusPill
                        tone={attemptDetail.attempt.status === "graded" ? "good" : "warn"}
                      >
                        {attemptStatusLabel(attemptDetail.attempt.status)}
                      </StatusPill>
                    </div>

                    {graderRows.map(({ questionId, question: q, answer: ans }) => {
                      const maxPts = q?.points ?? 1;
                      const draft = gradeDrafts[questionId] ?? {
                        pointsAwarded: String(ans?.pointsAwarded ?? 0),
                        feedback: ans?.feedback ?? "",
                      };
                      return (
                        <div key={ans?.id ?? `blank-${questionId}`} className="space-y-2 border border-rule bg-bone p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-ink">
                              {q?.prompt ?? "Question"}
                            </span>
                            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                              Max {maxPts} pts
                            </span>
                          </div>
                          <p className="bg-white p-2.5 text-sm text-ink border border-rule">
                            <strong className="font-mono text-[10px] uppercase tracking-[0.1em] text-[color:var(--text-secondary)]">
                              Student answer:{" "}
                            </strong>
                            {ans ? formatAnswerDisplay(ans.answerJson) : "No answer submitted (blank)"}
                          </p>
                          <div className="grid gap-3 sm:grid-cols-3">
                            <div>
                              <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                                Points awarded
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={maxPts}
                                step="0.5"
                                value={draft.pointsAwarded}
                                onChange={(e) =>
                                  setGradeDrafts((prev) => ({
                                    ...prev,
                                    [questionId]: {
                                      ...draft,
                                      pointsAwarded: e.target.value,
                                    },
                                  }))
                                }
                                className="mt-1 min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                                Feedback for student
                              </label>
                              <input
                                type="text"
                                value={draft.feedback}
                                onChange={(e) =>
                                  setGradeDrafts((prev) => ({
                                    ...prev,
                                    [questionId]: {
                                      ...draft,
                                      feedback: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="Add encouraging, specific feedback..."
                                className="mt-1 min-h-11 w-full border border-rule bg-white px-3 py-2 text-sm text-ink"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex min-h-11 w-full items-center justify-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                    >
                      Save &amp; finalize grade
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
