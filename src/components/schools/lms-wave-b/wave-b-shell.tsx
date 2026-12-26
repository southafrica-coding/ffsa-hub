"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, AlertTriangle, RefreshCw, Trash2 } from "lucide-react";
import { Masthead } from "@/components/ffsa";

/**
 * Staff links back to the Wave A Training Classroom screens (Classrooms,
 * Needs grading, Gradebook) so the course builder, quizzes and student
 * progress screens are never a dead end. Staff-only: rendered solely by
 * CourseWaveBHeader on /departments/[slug]/lms/courses/* pages.
 */
export function TrainingLmsSectionLinks({ slug }: { slug: string }) {
  const base = `/departments/${encodeURIComponent(slug)}/lms`;
  const links = [
    { label: "Classrooms", href: base },
    { label: "Needs grading", href: `${base}/grading` },
    { label: "Gradebook", href: `${base}/gradebook` },
  ];
  return (
    <nav
      aria-label="Training Classroom sections"
      className="flex flex-wrap items-center gap-x-1 gap-y-0 border-b border-rule bg-bone px-5 md:px-8"
    >
      <span className="mr-1 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
        Go to
      </span>
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className="inline-flex min-h-11 items-center px-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink underline decoration-rule underline-offset-4 hover:decoration-ink"
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

export type CourseWaveBTab = "builder" | "quizzes" | "progress";

export function CourseWaveBHeader({
  slug,
  courseId,
  active,
  title,
  context,
  actions,
}: {
  slug: string;
  courseId: string;
  active: CourseWaveBTab;
  title: string;
  context: string;
  actions?: React.ReactNode;
}) {
  const base = `/departments/${encodeURIComponent(slug)}/lms/courses/${encodeURIComponent(courseId)}`;
  const tabs: Array<{ key: CourseWaveBTab; label: string; href: string }> = [
    { key: "builder", label: "Course builder", href: `${base}/builder` },
    { key: "quizzes", label: "Quizzes", href: `${base}/quizzes` },
    { key: "progress", label: "Student progress", href: `${base}/progress` },
  ];

  return (
    <>
      <div className="border-b border-rule bg-bone px-5 py-2 md:px-8">
        <Link
          href={`/departments/${encodeURIComponent(slug)}/lms`}
          className="inline-flex min-h-11 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Classroom &amp; LMS
        </Link>
      </div>
      <Masthead context={context} title={title} actions={actions} />
      <TrainingLmsSectionLinks slug={slug} />
      <nav
        aria-label="Course workspace navigation"
        className="flex flex-wrap items-end gap-1 border-b border-ink bg-white px-5 pt-3 md:px-8"
      >
        {tabs.map((tab) => {
          const isCurrent = tab.key === active;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={isCurrent ? "page" : undefined}
              className={
                isCurrent
                  ? "inline-flex min-h-11 items-center bg-ink px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                  : "inline-flex min-h-11 items-center border border-b-0 border-rule bg-bone px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
              }
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}

export function WaveBUnavailableBanner({
  featureName,
  onRetry,
}: {
  featureName: string;
  onRetry?: () => void;
}) {
  return (
    <section
      role="status"
      aria-live="polite"
      className="mx-5 my-6 border border-ink bg-bone p-5 md:mx-8 md:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
            Classroom setup in progress
          </p>
          <h2 className="text-lg font-bold text-ink">{featureName} is not active yet</h2>
          <p className="max-w-xl text-sm text-[color:var(--text-secondary)]">
            The classroom update for this tool is still being rolled out. No work has been lost —
            check back shortly or tap retry below.
          </p>
        </div>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 border border-ink bg-white px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Try again
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function WaveBErrorNotice({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="mx-5 my-4 flex flex-col gap-3 border border-destructive bg-white p-4 sm:flex-row sm:items-center sm:justify-between md:mx-8"
    >
      <div className="flex items-start gap-2.5 text-sm text-ink">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
        <span>{message}</span>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 border border-ink bg-bone px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function WaveBLoadingSkeleton({ label = "Loading classroom..." }: { label?: string }) {
  return (
    <div className="space-y-4 px-5 py-6 md:px-8" aria-busy="true" aria-label={label}>
      <div className="h-5 w-44 animate-pulse bg-bone-2" />
      <div className="grid gap-3 md:grid-cols-3">
        <div className="h-24 animate-pulse border border-rule bg-bone" />
        <div className="h-24 animate-pulse border border-rule bg-bone" />
        <div className="h-24 animate-pulse border border-rule bg-bone" />
      </div>
      <div className="h-44 animate-pulse border border-rule bg-bone" />
    </div>
  );
}

/** Human-readable attempt status labels (never raw "in_progress" / "submitted"). */
export function attemptStatusLabel(status: "in_progress" | "submitted" | "graded"): string {
  if (status === "in_progress") return "In progress";
  if (status === "submitted") return "Submitted";
  return "Graded";
}

/**
 * Two-tap inline delete: the first tap reveals "Confirm delete" + "Cancel"
 * (both >= 44px) so a stray tap never removes a module, lesson, attachment,
 * quiz, or question.
 */
export function ConfirmDeleteButton({
  label,
  onConfirm,
  disabled = false,
  warning,
}: {
  /** Accessible name for the trash button, e.g. "Delete Week 1". */
  label: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  /** Optional short note shown beside the confirmation, e.g. "This also removes its lessons." */
  warning?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        disabled={disabled}
        aria-label={label}
        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rule bg-white text-destructive hover:border-destructive disabled:opacity-50"
      >
        <Trash2 className="h-4 w-4" aria-hidden />
      </button>
    );
  }
  return (
    <div role="group" aria-label={`${label} confirmation`} className="flex flex-wrap items-center gap-1.5">
      {warning ? (
        <span className="text-xs text-[color:var(--text-secondary)]">{warning}</span>
      ) : null}
      <button
        type="button"
        onClick={() => {
          setConfirming(false);
          void onConfirm();
        }}
        disabled={disabled}
        className="inline-flex min-h-11 items-center border border-destructive bg-destructive px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-white disabled:opacity-50"
      >
        Confirm delete
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        className="inline-flex min-h-11 items-center border border-rule bg-white px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink hover:border-ink"
      >
        Cancel
      </button>
    </div>
  );
}

export type StudentClassroomTab = "classroom" | "grades" | "progress" | "quiz";

/**
 * Student cross-navigation between Classroom, My grades (Wave A) and
 * My progress / Quizzes (Wave B). Every student classroom screen shows the
 * same four destinations (>= 44px targets), so none of them is a dead end.
 */
export function StudentWaveBNav({
  enrollmentId,
  active,
}: {
  enrollmentId: string;
  active: StudentClassroomTab;
  /** Accepted for compatibility with earlier callers; the Quizzes tab always links to the list. */
  quizId?: string | null;
}) {
  const base = `/my-schools/${encodeURIComponent(enrollmentId)}`;
  const items: Array<{ key: StudentClassroomTab; label: string; href: string }> = [
    { key: "classroom", label: "Classroom", href: base },
    { key: "grades", label: "My grades", href: `${base}/grades` },
    { key: "progress", label: "My progress", href: `${base}/progress` },
  ];
  // Always shown, on every student classroom screen, and always pointing at the
  // student's Quizzes list so the tab never depends on knowing a quiz id.
  items.push({ key: "quiz", label: "Quizzes", href: `${base}/quizzes` });
  return (
    <nav
      aria-label="My classroom navigation"
      className="flex flex-wrap items-end gap-1 border-b border-ink bg-white px-5 pt-3 md:px-8"
    >
      {items.map((item) => {
        const isCurrent = item.key === active;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={isCurrent ? "page" : undefined}
            className={
              isCurrent
                ? "inline-flex min-h-11 items-center bg-ink px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                : "inline-flex min-h-11 items-center border border-b-0 border-rule bg-bone px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
            }
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
