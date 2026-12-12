"use client";

/**
 * Frame 14c — applicant review.
 *
 * Everything about one applicant on one screen: the pipeline across the top,
 * her answers down the middle, references and readiness on the right, and a
 * decision bar pinned to the bottom OUTSIDE the scroll so it is never scrolled
 * away from.
 *
 * The size of the answer text is not decoration. 15px/1.5 body copy is the
 * point of this screen — it is the one place in the Hub where reading matters
 * more than density, so do not shrink answers to fit more in.
 */

import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  INTERVIEW_OUTCOME_LABEL,
  INTERVIEW_OUTCOMES,
  type InterviewOutcome,
} from "@/lib/schools/interview-outcomes";
import { cn } from "@/lib/utils/cn";

/**
 * Keeps one part of the review screen from taking the rest down. A bad answer,
 * reference or email row shows a line here; the interview notes box beside it
 * stays mounted with whatever was typed.
 */
/** The digest Next puts on redirect(), notFound() and friends. */
export function isNextControlFlowError(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_");
}

export class ReviewSectionBoundary extends Component<
  { label: string; children: ReactNode },
  { failed: boolean; error: unknown }
> {
  state: { failed: boolean; error: unknown } = { failed: false, error: null };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isNextControlFlowError(error)) return;
    console.error(`[hub] applicant review: ${this.props.label} failed`, error, info.componentStack);
  }

  render() {
    if (this.state.failed) {
      // redirect() and notFound() are control flow, not failures: let them reach Next.
      if (isNextControlFlowError(this.state.error)) throw this.state.error;
      return (
        <p role="alert" className="px-5 py-4 text-[13px] text-destructive">
          Could not show {this.props.label}. Your interview notes are not affected.
        </p>
      );
    }
    return this.props.children;
  }
}

export type ReviewAnswer = { question_id: string; question_label: string; answer: string };

export type ReviewReference = {
  id: string;
  slotLabel: string;
  status: string;
  refereeName: string;
  org: string | null;
};

export type ReviewCheck = { label: string; value: string; ok: boolean };

export type PipelineStage = { key: string; label: string; count: number };

export type ChangeRequestHistoryItem = {
  id: string;
  when: string;
  who: string;
  text: string;
  note?: string | null;
  sections?: string | null;
  state: "open" | "done" | "past";
};

export type ReviewBanner = {
  tone: "requested" | "resubmitted";
  title: string;
  body: string;
};

export type ShownInterviewReview = {
  id: string;
  authorName: string;
  outcome: InterviewOutcome;
  notes: string | null;
  /** Already formatted for the row, e.g. "09 NOV 2026". */
  when: string;
  mine: boolean;
};

function saveButton(label: string, saving: boolean, onClick: () => void, disabled: boolean) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="shrink-0 border border-ink bg-ink px-3 py-2 font-mono text-[10px] font-bold tracking-[0.12em] text-white hover:bg-[var(--ink-bg-hover)] disabled:opacity-50"
    >
      {saving ? "SAVING…" : label}
    </button>
  );
}

export function ApplicantReview({
  name,
  email,
  phone,
  contextLine,
  stages,
  currentStatus,
  answers,
  references,
  refsLoading,
  checks,
  note,
  noteMeta,
  noteSaving,
  noteFeedback,
  onSaveNote,
  interviewReviews,
  interviewLoading,
  interviewReady,
  interviewNotes,
  interviewOutcome,
  onInterviewNotesChange,
  onInterviewOutcomeChange,
  onSaveInterview,
  onInterviewBlur,
  interviewBlocked = false,
  interviewStatus,
  interviewSaving,
  interviewFeedback,
  acceptConsequence,
  busy,
  renderAnswer,
  onNoteChange,
  onDecision,
  onClose,
  extras,
  banner,
  flaggedQuestionIds,
  updatedQuestionIds,
  requestHistory,
  onSendBack,
  sendBackLabel,
  sendBackBusy,
  canDecide = true,
  resendAcceptance,
}: {
  name: string;
  email: string;
  phone: string | null;
  /** Mono strap above the name: school · submitted · age · city. */
  contextLine: string;
  stages: PipelineStage[];
  currentStatus: string;
  answers: ReviewAnswer[];
  references: ReviewReference[];
  refsLoading: boolean;
  checks: ReviewCheck[];
  note: string;
  noteMeta: string | null;
  noteSaving: boolean;
  /** "Saved" or an error. Null when there is nothing to say. */
  noteFeedback: { tone: "ok" | "error"; text: string } | null;
  onSaveNote: () => void;
  interviewReviews: ShownInterviewReview[];
  interviewLoading: boolean;
  /** False until this applicant's reviews have loaded, so a save cannot blank one. */
  interviewReady: boolean;
  interviewNotes: string;
  interviewOutcome: InterviewOutcome;
  onInterviewNotesChange: (value: string) => void;
  onInterviewOutcomeChange: (value: InterviewOutcome) => void;
  onSaveInterview: () => void;
  /** Leaving the notes box or the outcome select saves them. */
  onInterviewBlur?: () => void;
  /** True while the reviewer has to choose between the Hub copy and the device copy. */
  interviewBlocked?: boolean;
  /** Saving / saved / kept-on-this-device line and the restored-notes notice. */
  interviewStatus?: React.ReactNode;
  interviewSaving: boolean;
  interviewFeedback: { tone: "ok" | "error"; text: string } | null;
  /** Mono sentence beside the decision buttons, stating what Accept does. */
  acceptConsequence: string;
  busy: boolean;
  /** Answers can be uploaded files; the parent owns the storage-aware render. */
  renderAnswer?: (answer: string) => React.ReactNode;
  onNoteChange: (value: string) => void;
  onDecision: (status: "rejected" | "waitlisted" | "accepted") => void;
  onClose: () => void;
  /** Reference chasing, email history, staff assignment — parent-owned. Rendered
   *  inline under the answers: it is all part of the application. */
  extras?: React.ReactNode;
  banner?: ReviewBanner | null;
  flaggedQuestionIds?: string[];
  updatedQuestionIds?: string[];
  requestHistory?: ChangeRequestHistoryItem[];
  onSendBack?: () => void;
  sendBackLabel?: string;
  sendBackBusy?: boolean;
  /** False for assigned staff on their own board — they can send back, not decide. */
  canDecide?: boolean;
  /** The "Resend acceptance email" action. Passed only for an accepted applicant. */
  resendAcceptance?: React.ReactNode;
}) {
  // The admin shell animates its content wrapper, and a transformed ancestor
  // becomes the containing block for `position: fixed` — which trapped this
  // screen inside the content column and let it grow past the viewport. It
  // portals to <body> so "one screen, decision bar pinned" actually holds.
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  // Escape closes, like every other overlay in the Hub.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // The body must not scroll behind a screen that owns the viewport.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  if (!mounted) return null;

  const locked = busy || noteSaving || interviewSaving || !!sendBackBusy;
  const flagged = new Set(flaggedQuestionIds ?? []);
  const updated = new Set(updatedQuestionIds ?? []);

  return createPortal(
    // data-pause-auto-refresh: the shell's 10-second refresh stays off while
    // this screen is open. A refresh that fails reloads the page.
    <div data-pause-auto-refresh="" className="fixed inset-0 z-50 flex flex-col bg-white">
      {/* ── Pipeline strip. Horizontal on a phone so the new send-back stages still fit. ── */}
      <div className="flex shrink-0 items-start gap-2 border-b border-ink bg-[var(--surface-hover)] px-3 py-3 md:px-6">
        <div className="flex min-w-0 flex-1 flex-nowrap gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex-wrap">
          {stages.map((s) => {
            const hot = s.key === currentStatus;
            return (
              <div
                key={s.key}
                className={cn(
                  "w-[102px] shrink-0 border px-2 py-2 md:w-auto md:min-w-[88px] md:flex-1",
                  hot ? "border-ink bg-yellow" : "border-rule bg-white"
                )}
              >
                <div className="numeral text-[22px] leading-none sm:text-[24px]">{s.count}</div>
                <div className="mt-1 font-mono text-[8px] font-bold leading-tight tracking-[0.06em] text-[color:var(--text-secondary)] sm:text-[8.5px]">
                  {s.label}
                </div>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close applicant review"
          className="shrink-0 px-2 py-2 font-mono text-[14px] text-ink hover:text-electric"
        >
          ✕
        </button>
      </div>

      {banner && (
        <div
          className={cn(
            "mx-4 mt-3 shrink-0 border border-ink px-3.5 py-3 md:mx-7 md:mt-4",
            banner.tone === "resubmitted" ? "border-[color:var(--green)] bg-[color:var(--surface-hover)]" : "bg-[color:var(--yellow-dim)]"
          )}
        >
          <p className="text-[14px] font-semibold text-ink">{banner.title}</p>
          <p className="mt-0.5 text-[13px] text-[color:var(--text-secondary)]">{banner.body}</p>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:overflow-hidden lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[minmax(0,1fr)]">
        {/* ── Her answers ── */}
        <div className="flex min-w-0 flex-col border-ink lg:border-r">
          <div className="shrink-0 border-b border-rule px-6 pb-4 pt-5 md:px-7">
            <div className="mb-2 flex items-center gap-2.5">
              <span className="h-[3px] w-4 shrink-0 bg-yellow" />
              <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.18em] text-[color:var(--text-secondary)]">
                {contextLine}
              </span>
            </div>
            <h2 className="m-0 font-display text-[46px] font-black uppercase leading-[0.92] text-ink">
              {name}
            </h2>
            <div className="mt-2 text-[13px] text-[color:var(--text-secondary)]">
              {email}
              {phone ? ` · ${phone}` : ""}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-7 md:px-7">
            {requestHistory && requestHistory.length > 0 && (
              <div className="mb-4 border border-ink bg-bone p-3 lg:hidden">
                <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                  Request history
                </p>
                <ChangeRequestHistoryList items={requestHistory} />
              </div>
            )}
            <ReviewSectionBoundary label="the answers">
            {answers.length === 0 ? (
              <p className="mono-label py-10 text-center">No answers on this application</p>
            ) : (
              answers.map((a, i) => {
                const isUpdated = updated.has(a.question_id);
                const isFlagged = flagged.has(a.question_id);
                return (
                <div
                  key={`${a.question_id}-${i}`}
                  className={cn(
                    "border-b border-rule py-4",
                    (isFlagged || isUpdated) &&
                      "-mx-2 border-l-[3px] border-l-yellow bg-[color:var(--yellow-dim)] px-2"
                  )}
                >
                  {(isUpdated || isFlagged) && (
                    <span className="mb-1.5 inline-block bg-yellow px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink">
                      {isUpdated ? "Updated" : "Needs an update"}
                    </span>
                  )}
                  <div className="mb-1.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
                    {a.question_label}
                  </div>
                  {/* 15px / 1.5. This is the whole point of the screen. */}
                  <div className="text-[15px] leading-[1.5] text-ink [text-wrap:pretty]">
                    {renderAnswer ? renderAnswer(a.answer) : a.answer}
                  </div>
                </div>
              );
              })
            )}
            </ReviewSectionBoundary>

            {extras && (
              <div className="pb-6">
                {/* A deliberate seam. The answers above are hers; everything
                    below is what the team has done about them — and it is
                    styled from the pre-redesign screens, so it needs a
                    boundary rather than bleeding into her application. */}
                <div className="section-bar -mx-6 mt-2 md:-mx-7">
                  <span className="section-bar-title">Chasing, history &amp; assignment</span>
                </div>
                <div className="mt-5">
                  <ReviewSectionBoundary label="this section">{extras}</ReviewSectionBoundary>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── References · readiness · note ── */}
        <div className="flex min-w-0 flex-col overflow-y-auto border-t border-ink lg:border-t-0">
          <div className="section-bar">
            <span className="section-bar-title">References</span>
          </div>
          {refsLoading ? (
            <p className="mono-label px-5 py-4">Loading…</p>
          ) : references.length === 0 ? (
            <p className="px-5 py-4 text-[13px] text-[color:var(--text-tertiary)]">
              No references were provided with this application.
            </p>
          ) : (
            references.map((r) => (
              <div key={r.id} className="border-b border-rule px-5 py-3">
                <div className="flex items-baseline justify-between gap-2.5">
                  <span className="font-mono text-[9px] font-bold tracking-[0.16em] text-[color:var(--text-tertiary)]">
                    {r.slotLabel}
                  </span>
                  <span
                    className={cn(
                      "font-mono text-[9px] font-bold tracking-[0.12em]",
                      r.status === "submitted"
                        ? "text-[color:var(--green-text)]"
                        : "text-[color:var(--amber)]"
                    )}
                  >
                    {r.status === "submitted" ? "IN" : r.status.replace(/_/g, " ").toUpperCase()}
                  </span>
                </div>
                <div className="mt-1 text-[14px] font-bold text-ink">{r.refereeName}</div>
                {r.org && (
                  <div className="text-[12.5px] text-[color:var(--text-secondary)]">{r.org}</div>
                )}
              </div>
            ))
          )}

          <div className="section-bar mt-3.5">
            <span className="section-bar-title">Readiness</span>
          </div>
          {checks.map((c) => (
            <div
              key={c.label}
              className="flex items-center justify-between gap-2.5 border-b border-rule px-5 py-2.5"
            >
              <span className="text-[14px] font-semibold text-ink">{c.label}</span>
              <span
                className={cn(
                  "shrink-0 font-mono text-[9px] font-bold tracking-[0.12em]",
                  c.ok ? "text-[color:var(--green-text)]" : "text-[color:var(--amber)]"
                )}
              >
                {c.value}
              </span>
            </div>
          ))}

          <div className="section-bar mt-3.5">
            <span className="section-bar-title">Interview notes</span>
          </div>
          {interviewLoading ? (
            <p className="mono-label px-5 py-4">Loading…</p>
          ) : interviewReviews.length === 0 ? (
            <p className="px-5 py-4 text-[13px] text-[color:var(--text-tertiary)]">
              No interview notes yet.
            </p>
          ) : (
            interviewReviews.map((review) => (
              <div key={review.id} className="border-b border-rule px-5 py-3">
                <div className="flex items-baseline justify-between gap-2.5">
                  <span className="text-[14px] font-bold text-ink">
                    {review.authorName}
                    {review.mine ? " · You" : ""}
                  </span>
                  <span className="shrink-0 text-right font-mono text-[9px] font-bold tracking-[0.12em] text-[color:var(--text-secondary)]">
                    {INTERVIEW_OUTCOME_LABEL[review.outcome].toUpperCase()}
                    {review.when ? ` · ${review.when}` : ""}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-[14px] leading-[1.5] text-ink">
                  {review.notes?.trim() ? review.notes : "No written notes."}
                </p>
              </div>
            ))
          )}

          <div className="border-b border-rule px-5 py-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="mono-label">Your interview notes</div>
              {saveButton(
                "SAVE INTERVIEW NOTES",
                interviewSaving,
                onSaveInterview,
                locked || interviewLoading || !interviewReady || interviewBlocked
              )}
            </div>
            <label className="mb-3 block">
              <span className="mono-label mb-1.5 block">Interview outcome</span>
              <select
                value={interviewOutcome}
                disabled={interviewLoading || !interviewReady || interviewBlocked}
                onChange={(e) => onInterviewOutcomeChange(e.target.value as InterviewOutcome)}
                onBlur={onInterviewBlur}
                className="w-full border border-ink bg-white px-2 py-2 text-[14px] text-ink focus:outline-none disabled:opacity-50"
              >
                {INTERVIEW_OUTCOMES.map((value) => (
                  <option key={value} value={value}>
                    {INTERVIEW_OUTCOME_LABEL[value]}
                  </option>
                ))}
              </select>
            </label>
            <textarea
              value={interviewNotes}
              onChange={(e) => onInterviewNotesChange(e.target.value)}
              onBlur={onInterviewBlur}
              rows={6}
              disabled={interviewLoading || !interviewReady || interviewBlocked}
              placeholder="What you heard in the interview…"
              aria-label="Your interview notes"
              className="w-full resize-y border-0 border-l-[3px] border-ink bg-transparent pl-3 text-[14px] leading-[1.5] text-ink placeholder:text-[color:var(--text-tertiary)] focus:outline-none disabled:opacity-50"
            />
            {interviewFeedback && (
              <p
                className={cn(
                  "mt-2 text-[13px]",
                  interviewFeedback.tone === "ok"
                    ? "text-[color:var(--green-text)]"
                    : "text-destructive"
                )}
              >
                {interviewFeedback.text}
              </p>
            )}
            {interviewStatus}
          </div>

          {requestHistory && requestHistory.length > 0 && (
            <div className="hidden border-t border-rule px-5 py-4 lg:block">
              <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                Request history
              </p>
              <ChangeRequestHistoryList items={requestHistory} />
            </div>
          )}

          {resendAcceptance && (
            <div className="border-t border-rule px-5 py-4">
              <p className="mb-1 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                Acceptance email
              </p>
              <p className="mb-3 text-[13px] text-[color:var(--text-secondary)]">
                Lost it, or it went to Junk? Send the acceptance email again. It never includes an account setup link.
              </p>
              {resendAcceptance}
            </div>
          )}

          <div className="mt-auto border-t border-rule bg-bone px-5 py-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <label htmlFor="applicant-internal-note" className="mono-label">
                {noteMeta ?? "Internal note"}
              </label>
              {saveButton("SAVE NOTE", noteSaving, onSaveNote, locked)}
            </div>
            <textarea
              id="applicant-internal-note"
              value={note}
              onChange={(e) => onNoteChange(e.target.value)}
              rows={4}
              placeholder="What the team should know before deciding…"
              className="w-full resize-y border-0 border-l-[3px] border-ink bg-transparent pl-3 text-[14px] leading-[1.5] text-ink placeholder:text-[color:var(--text-tertiary)] focus:outline-none"
            />
            <p className="mt-2 text-[12.5px] text-[color:var(--text-secondary)]">
              Saves the note only. This applicant&apos;s status stays as it is.
            </p>
            {noteFeedback && (
              <p
                className={cn(
                  "mt-2 text-[13px]",
                  noteFeedback.tone === "ok" ? "text-[color:var(--green-text)]" : "text-destructive"
                )}
              >
                {noteFeedback.text}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ── Decision bar — outside the scroll, always reachable ── */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-ink bg-white px-5 py-3.5 md:flex-row md:items-center md:justify-between md:px-6">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
          {acceptConsequence}
        </span>
        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-end">
          {onSendBack && (
            <button
              type="button"
              disabled={locked}
              onClick={onSendBack}
              className="min-h-11 w-full border border-ink bg-yellow px-4 py-2.5 font-mono text-[10px] font-bold tracking-[0.12em] text-ink hover:bg-[color:var(--yellow-dim)] disabled:opacity-50 md:w-auto md:min-w-[220px]"
            >
              {sendBackBusy ? "SENDING…" : (sendBackLabel ?? "SEND BACK FOR CHANGES").toUpperCase()}
            </button>
          )}
          {canDecide && (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={locked}
                onClick={() => onDecision("rejected")}
                className="min-h-11 flex-1 border border-rule-strong px-4 py-2.5 font-mono text-[10px] font-bold tracking-[0.12em] text-[color:var(--text-secondary)] hover:border-ink hover:text-ink disabled:opacity-50 md:flex-none"
              >
                REJECT
              </button>
              <button
                type="button"
                disabled={locked}
                onClick={() => onDecision("waitlisted")}
                className="min-h-11 flex-1 border border-ink px-4 py-2.5 font-mono text-[10px] font-bold tracking-[0.12em] text-ink hover:bg-bone disabled:opacity-50 md:flex-none"
              >
                WAITLIST
              </button>
              <button
                type="button"
                disabled={locked}
                onClick={() => onDecision("accepted")}
                className="min-h-11 flex-1 bg-ink px-5 py-2.5 font-mono text-[10px] font-bold tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)] disabled:opacity-50 md:flex-none"
              >
                {busy ? "SAVING…" : "ACCEPT →"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}


function ChangeRequestHistoryList({ items }: { items: ChangeRequestHistoryItem[] }) {
  return (
    <div>
      {items.map((item) => (
        <div key={item.id} className="grid grid-cols-[14px_minmax(0,1fr)] gap-2.5 border-b border-rule py-2.5 last:border-b-0">
          <span
            className={cn(
              "mt-1 h-2.5 w-2.5 rounded-full",
              item.state === "open"
                ? "border-2 border-ink bg-yellow"
                : item.state === "done"
                  ? "bg-[color:var(--green,#3E7F2B)]"
                  : "bg-ink"
            )}
          />
          <div>
            <p className="font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
              {item.when} · {item.who}
            </p>
            <p className="mt-0.5 text-[13.5px] text-ink">{item.text}</p>
            {item.note && (
              <p className="mt-1.5 border-l-[3px] border-yellow pl-2.5 text-[13px] text-[color:var(--text-secondary)]">
                {item.note}
              </p>
            )}
            {item.sections && (
              <p className="mt-1 text-[12.5px] text-[color:var(--text-secondary)]">{item.sections}</p>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
