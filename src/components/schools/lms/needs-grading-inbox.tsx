"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Loader2,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill } from "@/components/ffsa";
import { AttemptBody } from "./grade-drawer";
import { TrainingLmsHeader } from "./training-lms-nav";
import {
  formatDue,
  formatPoints,
  validatePoints,
  type AttemptWithDetail,
} from "@/lib/schools/lms-assignments";
import {
  filterGradingQueue,
  friendlyLmsError,
  getQueueNavigation,
  type GradingQueueFilter,
  type GradingQueueItem,
} from "@/lib/schools/lms-wave-a";

type StudentHistoryPayload = {
  student: { enrollment_id: string; name: string };
  attempts: AttemptWithDetail[];
  current_submission_id: string | null;
};

type SchoolOption = { programId: string; programName: string; programCode: string };

const FILTER_OPTIONS: Array<{ key: GradingQueueFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "ungraded", label: "Ungraded" },
  { key: "resubmitted", label: "Resubmitted" },
  { key: "late", label: "Late" },
  { key: "draft", label: "Held drafts" },
];

async function lmsFetch(
  url: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal
) {
  try {
    const res = await fetch(url, {
      method,
      signal,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const code = typeof data.error === "string" ? data.error : res.status;
      const serverMsg =
        typeof data.message === "string"
          ? data.message
          : typeof data.error === "string"
            ? data.error
            : null;
      return {
        ok: false as const,
        aborted: false as const,
        code,
        message: friendlyLmsError(code, serverMsg),
        data,
      };
    }
    return { ok: true as const, aborted: false as const, data };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false as const, aborted: true as const, code: "aborted", message: "", data: {} };
    }
    return {
      ok: false as const,
      aborted: false as const,
      code: "network",
      message: friendlyLmsError("service_unavailable"),
      data: {},
    };
  }
}

export function NeedsGradingInbox({
  slug,
  initialQueue,
  schools,
  initialProgramId = "all",
  initialSubmissionId = null,
}: {
  slug: string;
  initialQueue: GradingQueueItem[];
  schools: SchoolOption[];
  initialProgramId?: string;
  initialSubmissionId?: string | null;
}) {
  const router = useRouter();
  const [queue, setQueue] = useState<GradingQueueItem[]>(initialQueue);
  // Follow fresh server data after router.refresh(), so the "Needs grading" badge
  // and queue stay in step with what was just graded.
  useEffect(() => {
    setQueue(initialQueue);
  }, [initialQueue]);
  const [releasedIds, setReleasedIds] = useState<Record<string, boolean>>({});
  const [programFilter, setProgramFilter] = useState<string>(initialProgramId || "all");
  const [statusFilter, setStatusFilter] = useState<GradingQueueFilter>("all");
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState<string | null>(
    initialSubmissionId ?? initialQueue[0]?.submissionId ?? null
  );
  const [mobileView, setMobileView] = useState<"list" | "grader">(
    initialSubmissionId ? "grader" : "list"
  );

  // Grader state for the active submission
  const [history, setHistory] = useState<StudentHistoryPayload | null>(null);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [points, setPoints] = useState("");
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // S3: request sequence token + AbortController prevent stale out-of-order responses.
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const filtered = useMemo(
    () =>
      filterGradingQueue(queue, {
        programId: programFilter,
        filter: statusFilter,
        search,
      }),
    [queue, programFilter, statusFilter, search]
  );

  const activeItem = useMemo(
    () => filtered.find((i) => i.submissionId === activeId) ?? filtered[0] ?? null,
    [filtered, activeId]
  );

  const nav = useMemo(
    () => getQueueNavigation(filtered, activeItem?.submissionId ?? null),
    [filtered, activeItem?.submissionId]
  );

  const loadStudentHistory = useCallback(async (item: GradingQueueItem) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoadingHistory(true);
    setError(null);
    // S2: do NOT clear savedNotice here so release/save toasts survive reload & advance.
    setHistory(null);
    setSelectedAttemptId(null);

    const url = `/api/schools/programs/${encodeURIComponent(item.programId)}/lms/assignments/${encodeURIComponent(item.assignmentId)}/students/${encodeURIComponent(item.enrollmentId)}`;
    const r = await lmsFetch(url, "GET", undefined, controller.signal);

    // Ignore aborted or superseded responses (S3).
    if (r.aborted || seq !== requestSeqRef.current) return;

    setLoadingHistory(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    const payload = r.data as unknown as StudentHistoryPayload;
    setHistory(payload);
    setSelectedAttemptId(payload.current_submission_id ?? payload.attempts[0]?.id ?? null);
  }, []);

  useEffect(() => {
    if (!activeItem) {
      abortRef.current?.abort();
      setHistory(null);
      setSelectedAttemptId(null);
      return;
    }
    void loadStudentHistory(activeItem);
    return () => {
      abortRef.current?.abort();
    };
  }, [activeItem, loadStudentHistory]);

  const selectedAttempt = useMemo(
    () => history?.attempts.find((a) => a.id === selectedAttemptId) ?? null,
    [history, selectedAttemptId]
  );
  const isCurrentAttempt = Boolean(
    selectedAttempt && selectedAttempt.id === history?.current_submission_id
  );

  useEffect(() => {
    setPoints(selectedAttempt?.grade ? String(selectedAttempt.grade.points) : "");
    setFeedback(selectedAttempt?.grade?.feedback ?? "");
  }, [selectedAttempt?.id, selectedAttempt?.grade]);

  const goToItem = useCallback((item: GradingQueueItem | null) => {
    if (!item) return;
    setSavedNotice(null);
    setError(null);
    setActiveId(item.submissionId);
    setMobileView("grader");
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!e.altKey) return;
      if (e.key === "ArrowLeft" && nav.prev) {
        e.preventDefault();
        goToItem(nav.prev);
      } else if (e.key === "ArrowRight" && nav.next) {
        e.preventDefault();
        goToItem(nav.next);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [nav.prev, nav.next, goToItem]);

  async function downloadFile(fileId: string) {
    if (!activeItem) return;
    const url = `/api/schools/programs/${encodeURIComponent(activeItem.programId)}/lms/files/${encodeURIComponent(fileId)}`;
    const r = await lmsFetch(url);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    window.location.assign(r.data.url as string);
  }

  async function handleSave(mode: "draft" | "release" | "release_next") {
    if (!activeItem || !selectedAttempt || !isCurrentAttempt) return;

    // S4: validate points client-side before sending so type="button" clicks show clear errors.
    const checked = validatePoints(points, activeItem.maxPoints);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }

    setSaving(true);
    setError(null);
    setSavedNotice(null);

    const release = mode === "release" || mode === "release_next";
    const url = `/api/schools/programs/${encodeURIComponent(activeItem.programId)}/lms/submissions/${encodeURIComponent(selectedAttempt.id)}/grade`;
    const r = await lmsFetch(url, "PUT", {
      points: checked.value,
      feedback,
      release,
      expected_updated_at: selectedAttempt.grade?.updated_at ?? null,
    });
    setSaving(false);

    if (!r.ok) {
      setError(r.message);
      if (r.code === "grade_changed") {
        await loadStudentHistory(activeItem);
      }
      return;
    }

    if (mode === "release_next") {
      // Advance to the next student and keep the confirmation toast visible (S1, S2).
      const nextCandidate = nav.next ?? nav.prev ?? null;
      setSavedNotice(`Released grade for ${activeItem.studentName}.`);
      setQueue((prev) => prev.filter((item) => item.submissionId !== activeItem.submissionId));
      setActiveId(nextCandidate ? nextCandidate.submissionId : null);
      router.refresh();
    } else if (mode === "release") {
      // S1: "Release only" stays on the current student and reloads their released grade.
      setReleasedIds((prev) => ({ ...prev, [activeItem.submissionId]: true }));
      setSavedNotice(`Released grade for ${activeItem.studentName}.`);
      await loadStudentHistory(activeItem);
      router.refresh();
    } else {
      setQueue((prev) =>
        prev.map((item) =>
          item.submissionId === activeItem.submissionId
            ? { ...item, queueStatus: "draft_grade", draftPoints: checked.value }
            : item
        )
      );
      setSavedNotice("Draft saved. Student will see it once you release.");
      await loadStudentHistory(activeItem);
    }
  }

  const remainingCount = queue.filter((i) => !releasedIds[i.submissionId]).length;

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <TrainingLmsHeader
        slug={slug}
        active="grading"
        context="Training · Cross-school grading"
        title="Needs grading"
        needsGradingCount={remainingCount}
      />

      {/* Filter bar */}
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
              placeholder="Search student, assignment, or school…"
              aria-label="Search grading queue"
              className="h-11 bg-white pl-9"
            />
          </div>

          <label className="flex items-center gap-2">
            <span className="sr-only">Filter by school</span>
            <select
              value={programFilter}
              onChange={(e) => setProgramFilter(e.target.value)}
              className="min-h-11 w-full border border-ink bg-white px-3 text-sm md:w-56"
              aria-label="Filter by school"
            >
              <option value="all">All schools ({schools.length})</option>
              {schools.map((s) => (
                <option key={s.programId} value={s.programId}>
                  {s.programCode} · {s.programName}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter queue by status">
          {FILTER_OPTIONS.map((opt) => {
            const on = statusFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setStatusFilter(opt.key)}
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

      {filtered.length === 0 ? (
        <div className="px-5 py-8 md:px-8">
          <div className="border border-ink bg-white p-6">
            <div className="flex items-center gap-2">
              <Check className="h-5 w-5 text-ink" aria-hidden />
              <h2 className="text-[16px] font-semibold">
                {queue.length === 0 ? "All caught up" : "No submissions match your filters"}
              </h2>
            </div>
            <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
              {queue.length === 0
                ? "There are no ungraded or resubmitted assignments waiting right now."
                : "Try clearing your search or switching back to All schools."}
            </p>
            {queue.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                className="mt-4 min-h-11"
                onClick={() => {
                  setProgramFilter("all");
                  setStatusFilter("all");
                  setSearch("");
                }}
              >
                Reset filters
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr]">
          {/* Queue list pane */}
          <aside
            aria-label="Submissions waiting to be graded"
            className={
              mobileView === "grader"
                ? "hidden border-r border-ink bg-bone lg:block"
                : "border-r border-ink bg-bone"
            }
          >
            <div className="border-b border-rule px-5 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
              {filtered.length} {filtered.length === 1 ? "submission" : "submissions"} in queue
            </div>
            <ul className="divide-y divide-rule">
              {filtered.map((item) => {
                const selected = item.submissionId === activeItem?.submissionId;
                const isReleased = Boolean(releasedIds[item.submissionId]);
                return (
                  <li key={item.submissionId}>
                    <button
                      type="button"
                      onClick={() => goToItem(item)}
                      className={
                        selected
                          ? "flex min-h-16 w-full flex-col gap-1 border-l-4 border-l-ink bg-white px-4 py-3 text-left"
                          : "flex min-h-16 w-full flex-col gap-1 bg-bone px-5 py-3 text-left hover:bg-white"
                      }
                    >
                      <div className="flex w-full items-start justify-between gap-2">
                        <span className="min-w-0 truncate text-[15px] font-semibold text-ink">
                          {item.studentName}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.1em] text-[color:var(--text-secondary)]">
                          {item.programCode}
                        </span>
                      </div>
                      <p className="w-full truncate text-[13px] text-[color:var(--text-secondary)]">
                        {item.assignmentTitle}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {isReleased ? (
                          <StatusPill tone="good">Released</StatusPill>
                        ) : item.queueStatus === "resubmitted" ? (
                          <StatusPill tone="warn">Resubmitted · #{item.attemptNo}</StatusPill>
                        ) : item.queueStatus === "draft_grade" ? (
                          <StatusPill tone="quiet">
                            Draft {item.draftPoints !== null ? `· ${item.draftPoints}/${item.maxPoints}` : ""}
                          </StatusPill>
                        ) : (
                          <StatusPill tone="quiet">Ungraded</StatusPill>
                        )}
                        {item.isLate ? <StatusPill tone="bad">Late</StatusPill> : null}
                        {item.submittedAt ? (
                          <span className="ml-auto font-mono text-[10px] text-[color:var(--text-secondary)]">
                            {formatDue(item.submittedAt)}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* Fast Grader View */}
          <section
            aria-label="Fast grader view"
            className={mobileView === "list" ? "hidden bg-white lg:block" : "bg-white"}
          >
            {activeItem ? (
              <div className="flex min-w-0 flex-col">
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-ink bg-white px-4 py-2.5 md:px-6">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMobileView("list")}
                      className="inline-flex min-h-11 items-center gap-1 border border-rule bg-bone px-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink lg:hidden"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                      Queue
                    </button>
                    <span className="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)] tabular-nums">
                      Student {nav.index + 1} of {nav.total}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!nav.hasPrev}
                      onClick={() => goToItem(nav.prev)}
                      aria-label="Previous student"
                      className="inline-flex min-h-11 items-center gap-1 border border-ink bg-bone px-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" aria-hidden />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={!nav.hasNext}
                      onClick={() => goToItem(nav.next)}
                      aria-label="Next student"
                      className="inline-flex min-h-11 items-center gap-1 border border-ink bg-ink px-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-white disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </div>

                <div className="border-b border-rule px-5 py-4 md:px-6">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                    {activeItem.programCode} · {activeItem.programName}
                  </p>
                  <h2 className="mt-1 text-[20px] font-semibold leading-tight text-ink">
                    {activeItem.studentName}
                  </h2>
                  <p className="mt-0.5 text-sm text-[color:var(--text-secondary)]">
                    {activeItem.assignmentTitle} · out of {activeItem.maxPoints} points
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {releasedIds[activeItem.submissionId] ? (
                      <StatusPill tone="good">Released</StatusPill>
                    ) : activeItem.queueStatus === "resubmitted" ? (
                      <StatusPill tone="warn">Resubmitted (Attempt {activeItem.attemptNo})</StatusPill>
                    ) : null}
                    {activeItem.isLate ? <StatusPill tone="bad">Late submission</StatusPill> : null}
                    {activeItem.dueAt ? (
                      <span className="inline-flex items-center gap-1 text-xs text-[color:var(--text-secondary)]">
                        <Clock className="h-3.5 w-3.5" aria-hidden />
                        Due {formatDue(activeItem.dueAt)}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="space-y-5 px-5 py-5 md:px-6">
                  {savedNotice ? (
                    <div
                      role="status"
                      className="border border-ink bg-bone px-4 py-3 text-sm font-medium text-ink"
                    >
                      {savedNotice}
                    </div>
                  ) : null}
                  {error ? (
                    <div
                      role="alert"
                      className="border border-destructive bg-white px-4 py-3 text-sm text-destructive"
                    >
                      {error}
                    </div>
                  ) : null}

                  {loadingHistory ? (
                    <div className="flex items-center gap-2 py-8 text-sm text-[color:var(--text-secondary)]">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      Loading submission and attempt history…
                    </div>
                  ) : history ? (
                    <>
                      <div className="border border-rule bg-bone p-3.5">
                        <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                          <History className="h-3.5 w-3.5" aria-hidden />
                          Submission history ({history.attempts.length}{" "}
                          {history.attempts.length === 1 ? "attempt" : "attempts"})
                        </div>
                        <div
                          role="tablist"
                          aria-label="Submission attempts"
                          className="mt-2.5 flex flex-wrap gap-2"
                        >
                          {history.attempts.map((attempt) => {
                            const isSel = attempt.id === selectedAttemptId;
                            const isCurr = attempt.id === history.current_submission_id;
                            return (
                              <button
                                key={attempt.id}
                                type="button"
                                role="tab"
                                aria-selected={isSel}
                                onClick={() => setSelectedAttemptId(attempt.id)}
                                className={
                                  isSel
                                    ? "min-h-11 border border-ink bg-ink px-3 py-1.5 text-left text-xs font-medium text-white"
                                    : "min-h-11 border border-rule bg-white px-3 py-1.5 text-left text-xs font-medium text-ink hover:border-ink"
                                }
                              >
                                <span className="block">
                                  Attempt {attempt.attempt_no}
                                  {isCurr ? " (Current)" : ""}
                                </span>
                                <span
                                  className={
                                    isSel
                                      ? "block text-[11px] text-white/80"
                                      : "block text-[11px] text-[color:var(--text-secondary)]"
                                  }
                                >
                                  {attempt.grade
                                    ? formatPoints(attempt.grade.points, activeItem.maxPoints)
                                    : "Not graded"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {selectedAttempt ? (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--text-secondary)]">
                            <span>
                              Attempt {selectedAttempt.attempt_no} · handed in{" "}
                              {formatDue(selectedAttempt.submitted_at)}
                            </span>
                            {selectedAttempt.is_late ? <StatusPill tone="bad">Late</StatusPill> : null}
                          </div>

                          <AttemptBody
                            attempt={selectedAttempt}
                            onDownload={(fileId) => void downloadFile(fileId)}
                          />

                          {isCurrentAttempt ? (
                            <form
                              className="space-y-4 border-t border-ink pt-4"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleSave("draft");
                              }}
                            >
                              <div>
                                <label
                                  htmlFor="grader-points"
                                  className="block font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink"
                                >
                                  Points (out of {activeItem.maxPoints})
                                </label>
                                <div className="mt-1.5 flex items-center gap-2">
                                  <Input
                                    id="grader-points"
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    max={activeItem.maxPoints}
                                    step="any"
                                    value={points}
                                    onChange={(e) => setPoints(e.target.value)}
                                    className="h-11 w-28 bg-white text-base tabular-nums"
                                    required
                                  />
                                  <span className="text-sm text-[color:var(--text-secondary)]">
                                    / {activeItem.maxPoints}
                                  </span>
                                </div>
                              </div>

                              <div>
                                <label
                                  htmlFor="grader-feedback"
                                  className="block font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink"
                                >
                                  Feedback for student
                                </label>
                                <Textarea
                                  id="grader-feedback"
                                  value={feedback}
                                  onChange={(e) => setFeedback(e.target.value)}
                                  rows={4}
                                  placeholder="Encouragement, clarity on points, or what to improve if they resubmit…"
                                  className="mt-1.5 bg-white"
                                />
                              </div>

                              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                                <Button
                                  type="button"
                                  className="min-h-11 flex-1"
                                  disabled={saving || points === ""}
                                  onClick={() =>
                                    void handleSave(nav.hasNext ? "release_next" : "release")
                                  }
                                >
                                  {saving
                                    ? "Saving…"
                                    : nav.hasNext
                                      ? "Release & next student"
                                      : "Release to student"}
                                </Button>
                                {nav.hasNext ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    className="min-h-11"
                                    disabled={saving || points === ""}
                                    onClick={() => void handleSave("release")}
                                  >
                                    Release only
                                  </Button>
                                ) : null}
                                <Button
                                  type="submit"
                                  variant="outline"
                                  className="min-h-11"
                                  disabled={saving || points === ""}
                                >
                                  Save draft
                                </Button>
                              </div>
                            </form>
                          ) : (
                            <div className="border border-rule bg-bone p-4 text-sm">
                              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                                Earlier attempt (read-only)
                              </p>
                              {selectedAttempt.grade ? (
                                <div className="mt-2 space-y-1">
                                  <p className="font-semibold">
                                    {formatPoints(selectedAttempt.grade.points, activeItem.maxPoints)}
                                  </p>
                                  {selectedAttempt.grade.feedback ? (
                                    <p className="whitespace-pre-wrap text-[color:var(--text-secondary)]">
                                      {selectedAttempt.grade.feedback}
                                    </p>
                                  ) : null}
                                </div>
                              ) : (
                                <p className="mt-1 text-[color:var(--text-secondary)]">
                                  No grade was recorded on this earlier attempt.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      )}
    </div>
  );
}
