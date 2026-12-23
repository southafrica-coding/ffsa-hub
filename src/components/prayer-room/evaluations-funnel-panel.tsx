"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  EVALUATION_FUNNEL_STAGES,
  allowedNextFunnelStages,
  canEvaluateCandidate,
  funnelStageHint,
  funnelStageLabel,
  isSelfApplication,
  resolveScheduleEvaluatorId,
  type EvaluationFunnelStage,
  type FunnelCandidateDto,
  type FunnelEvaluatorOption,
  type FunnelListResponse,
} from "@/lib/prayer-worship/wave4-types";
import { fetchEvaluationFunnel, transitionEvaluationCandidate } from "@/lib/prayer-worship/wave4-api";

interface EvaluationsFunnelPanelProps {
  viewerId: string;
  initialData?: FunnelListResponse;
  /** Active Prayer Room evaluators, loaded server-side for coordinators. */
  evaluators?: FunnelEvaluatorOption[];
}

function stageBadgeClass(stage: EvaluationFunnelStage): string {
  switch (stage) {
    case "applied":
      return "border-border bg-bone text-ink";
    case "scheduled":
      return "border-sky-700/30 bg-sky-50 text-sky-900";
    case "evaluated":
      return "border-amber-700/30 bg-amber-50 text-amber-900";
    case "signed_off":
      return "border-emerald-700/30 bg-emerald-50 text-emerald-900";
    case "coaching":
      return "border-purple-700/30 bg-purple-50 text-purple-900";
  }
}

function actionLabel(stage: EvaluationFunnelStage): string {
  switch (stage) {
    case "applied":
      return "Return to applied";
    case "scheduled":
      return "Schedule evaluation";
    case "evaluated":
      return "Record evaluation";
    case "signed_off":
      return "Sign off";
    case "coaching":
      return "Move to coaching";
  }
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
}

export default function EvaluationsFunnelPanel({ viewerId, initialData, evaluators = [] }: EvaluationsFunnelPanelProps) {
  const [data, setData] = useState<FunnelListResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState<boolean>(initialData === undefined);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [stageFilter, setStageFilter] = useState<EvaluationFunnelStage | "all">("all");
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<string>("");
  const [metAtDraft, setMetAtDraft] = useState<string>("");
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [evaluatorDraft, setEvaluatorDraft] = useState<string>("");

  const evaluatorOptions = (candidate: FunnelCandidateDto): FunnelEvaluatorOption[] => {
    const opts = new Map<string, string>();
    for (const e of evaluators) if (e.id !== candidate.applicantId) opts.set(e.id, e.name);
    if (candidate.evaluatorId && !opts.has(candidate.evaluatorId) && candidate.evaluatorId !== candidate.applicantId) {
      opts.set(candidate.evaluatorId, candidate.evaluatorName ?? "Current evaluator");
    }
    if (viewerId && viewerId !== candidate.applicantId && !opts.has(viewerId)) opts.set(viewerId, "Me");
    return Array.from(opts, ([id, name]) => ({ id, name }));
  };

  const loadFunnel = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchEvaluationFunnel();
    setLoading(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setData(res.data);
  }, []);

  useEffect(() => {
    if (initialData === undefined) {
      void loadFunnel();
    }
  }, [initialData, loadFunnel]);

  const candidates = useMemo(() => {
    const list = data?.candidates ?? [];
    if (stageFilter === "all") return list;
    return list.filter((c) => c.stage === stageFilter);
  }, [data, stageFilter]);

  const handleTransition = async (candidate: FunnelCandidateDto, nextStage: EvaluationFunnelStage) => {
    if (!canEvaluateCandidate(candidate, viewerId, Boolean(data?.canEvaluate))) return;
    setSubmittingId(candidate.id);
    setError(null);
    setNotice(null);

    const payload: { stage: EvaluationFunnelStage; notes?: string; metAt?: string; evaluatorId?: string } = {
      stage: nextStage,
    };
    if (nextStage === "scheduled") {
      const evaluatorId = resolveScheduleEvaluatorId({
        chosen: evaluatorDraft,
        currentEvaluatorId: candidate.evaluatorId,
        viewerId,
        applicantId: candidate.applicantId,
      });
      if (!evaluatorId) {
        setError("Choose an evaluator before scheduling this evaluation.");
        return;
      }
      payload.evaluatorId = evaluatorId;
    }
    if (notesDraft.trim()) payload.notes = notesDraft.trim();
    if (nextStage === "evaluated" && metAtDraft) {
      payload.metAt = new Date(metAtDraft).toISOString();
    }

    const res = await transitionEvaluationCandidate(candidate.id, payload);
    setSubmittingId(null);
    if (!res.ok) {
      setError(res.error.message);
      if (res.error.status === 409) void loadFunnel();
      return;
    }

    setData((prev) => {
      if (!prev) return prev;
      const updatedList = prev.candidates.map((c) => (c.id === candidate.id ? res.data.candidate : c));
      const counts = Object.fromEntries(EVALUATION_FUNNEL_STAGES.map((s) => [s, 0])) as Record<
        EvaluationFunnelStage,
        number
      >;
      for (const c of updatedList) counts[c.stage] += 1;
      return { ...prev, candidates: updatedList, counts };
    });
    setActiveCandidateId(null);
    setNotesDraft("");
    setMetAtDraft("");
    setNotice(
      `Moved ${candidate.applicantName ?? "candidate"} to ${funnelStageLabel(nextStage)}.`
    );
  };

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {EVALUATION_FUNNEL_STAGES.map((s) => (
            <div key={s} className="h-20 animate-pulse border border-border bg-bone" />
          ))}
        </div>
        <div className="h-36 animate-pulse border border-border bg-bone" />
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="border-b border-border pb-4">
        <h2 className="text-lg font-semibold text-ink">Musician Evaluations Funnel</h2>
        <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
          Track each musician through the 4-stage journey: Applied, Scheduled, Evaluated, and final outcome (Signed off or Coaching).
        </p>
      </div>

      {error ? (
        <div role="alert" className="border border-rose-700/30 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="border border-emerald-700/30 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="group" aria-label="Filter by evaluation stage">
        {EVALUATION_FUNNEL_STAGES.map((stage) => {
          const count = data?.counts?.[stage] ?? 0;
          const active = stageFilter === stage;
          return (
            <button
              key={stage}
              type="button"
              onClick={() => setStageFilter(active ? "all" : stage)}
              className={`min-h-11 border p-3 text-left transition-colors ${
                active ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:bg-bone"
              }`}
            >
              <span className={`block text-xs font-medium ${active ? "text-white/80" : "text-[color:var(--text-secondary)]"}`}>
                {funnelStageLabel(stage)}
              </span>
              <span className="mt-0.5 block text-xl font-semibold">{count}</span>
            </button>
          );
        })}
      </div>

      {stageFilter !== "all" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-border bg-bone px-4 py-2.5 text-sm">
          <span className="text-ink">
            Showing <strong>{funnelStageLabel(stageFilter)}</strong> — {funnelStageHint(stageFilter)}
          </span>
          <button
            type="button"
            onClick={() => setStageFilter("all")}
            className="inline-flex min-h-11 items-center border border-border bg-white px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink"
          >
            Show all stages
          </button>
        </div>
      ) : null}

      {candidates.length === 0 ? (
        <section className="border border-border bg-bone p-5">
          <h3 className="text-base font-semibold text-ink">No musicians in this stage</h3>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            {data?.scope === "own"
              ? "When you apply to join the prayer room or add a new seat, your progress will appear here."
              : "Applications will appear here as musicians apply for prayer room seats."}
          </p>
        </section>
      ) : (
        <div className="space-y-3">
          {candidates.map((candidate) => {
            const selfApp = isSelfApplication(candidate, viewerId);
            const canEvalThis = canEvaluateCandidate(candidate, viewerId, Boolean(data?.canEvaluate));
            const nextStages = allowedNextFunnelStages(candidate.stage, Boolean(data?.canManage), canEvalThis);
            const isOpen = activeCandidateId === candidate.id;
            const busy = submittingId === candidate.id;

            return (
              <article key={candidate.id} className="min-w-0 border border-border bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-ink">
                        {candidate.applicantName ?? "Prayer room applicant"}
                      </h3>
                      <span
                        className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium ${stageBadgeClass(
                          candidate.stage
                        )}`}
                      >
                        {funnelStageLabel(candidate.stage)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[color:var(--text-secondary)]">
                      {candidate.evaluatorName ? `Evaluator: ${candidate.evaluatorName}` : "No evaluator assigned yet"}
                      {candidate.createdAt ? ` · Applied ${formatShortDate(candidate.createdAt)}` : ""}
                    </p>
                  </div>

                  {nextStages.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (isOpen) {
                          setActiveCandidateId(null);
                        } else {
                          setActiveCandidateId(candidate.id);
                          setNotesDraft(candidate.latestEvaluation?.notes ?? candidate.decisionNote ?? "");
                          setMetAtDraft("");
                          setEvaluatorDraft(
                            resolveScheduleEvaluatorId({
                              currentEvaluatorId: candidate.evaluatorId,
                              viewerId,
                              applicantId: candidate.applicantId,
                            }) ?? ""
                          );
                        }
                      }}
                      className="inline-flex min-h-11 shrink-0 items-center border border-ink bg-bone px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-white"
                    >
                      {isOpen ? "Close" : "Update stage"}
                    </button>
                  ) : null}
                </div>

                {candidate.skills.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {candidate.skills.map((skill) => (
                      <span
                        key={skill.id}
                        className="border border-border bg-bone px-2.5 py-1 text-xs text-ink"
                      >
                        {skill.name}
                      </span>
                    ))}
                  </div>
                ) : null}

                {candidate.background ? (
                  <p className="mt-3 break-words text-sm text-[color:var(--text-secondary)]">{candidate.background}</p>
                ) : null}

                {candidate.latestEvaluation?.notes ? (
                  <div className="mt-3 border-l-2 border-border bg-bone px-3 py-2 text-sm text-ink">
                    <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]">
                      Latest evaluator notes
                    </span>
                    <p className="mt-0.5 break-words">{candidate.latestEvaluation.notes}</p>
                  </div>
                ) : null}

                {candidate.decisionNote ? (
                  <div className="mt-2 border-l-2 border-emerald-700/40 bg-bone px-3 py-2 text-sm text-ink">
                    <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]">
                      Decision note
                    </span>
                    <p className="mt-0.5 break-words">{candidate.decisionNote}</p>
                  </div>
                ) : null}

                {selfApp && data?.canEvaluate ? (
                  <p className="mt-3 border border-border bg-bone px-3 py-2.5 text-xs text-[color:var(--text-secondary)]">
                    You can&apos;t evaluate your own application. Another evaluator will review and update this stage.
                  </p>
                ) : null}

                {isOpen && nextStages.length > 0 && !selfApp ? (
                  <div className="mt-4 space-y-3 border-t border-border pt-4">
                    <label className="block">
                      <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                        Evaluator / decision notes
                      </span>
                      <textarea
                        rows={3}
                        value={notesDraft}
                        onChange={(e) => setNotesDraft(e.target.value)}
                        placeholder="Share clear, encouraging feedback from the audition or coaching check-in..."
                        className="mt-1.5 w-full border border-border bg-bone px-3 py-2 text-sm text-ink"
                      />
                    </label>
                    {nextStages.includes("scheduled") ? (
                      <label className="block max-w-sm">
                        <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                          Evaluator for this musician
                        </span>
                        <select
                          value={evaluatorDraft}
                          onChange={(e) => setEvaluatorDraft(e.target.value)}
                          className="mt-1.5 min-h-11 w-full border border-border bg-bone px-3 py-2 text-sm text-ink"
                        >
                          <option value="">Choose an evaluator</option>
                          {evaluatorOptions(candidate).map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.name}
                            </option>
                          ))}
                        </select>
                        <span className="mt-1 block text-xs text-[color:var(--text-secondary)]">
                          Pick who will meet and listen to this musician.
                        </span>
                      </label>
                    ) : null}
                    {nextStages.includes("evaluated") ? (
                      <label className="block max-w-xs">
                        <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                          Date & time met (optional)
                        </span>
                        <input
                          type="datetime-local"
                          value={metAtDraft}
                          onChange={(e) => setMetAtDraft(e.target.value)}
                          className="mt-1.5 min-h-11 w-full border border-border bg-bone px-3 py-2 text-sm text-ink"
                        />
                      </label>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      {nextStages.map((stage) => (
                        <button
                          key={stage}
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTransition(candidate, stage)}
                          className={`inline-flex min-h-11 items-center justify-center border px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] disabled:opacity-50 ${
                            stage === "signed_off"
                              ? "border-emerald-800 bg-emerald-800 text-white"
                              : stage === "coaching"
                                ? "border-purple-800 bg-purple-800 text-white"
                                : "border-ink bg-ink text-white"
                          }`}
                        >
                          {busy ? "Saving..." : actionLabel(stage)}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
