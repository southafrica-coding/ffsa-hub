"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Initials, Masthead } from "@/components/ffsa";
import { cn } from "@/lib/utils/cn";
import {
  WRAP_UP_STATUS_LABELS,
  confirmCopy,
  defaultOutcomes,
  formatEndedOn,
  summarizeOutcomes,
  summaryLine,
  type WrapUpOutcome,
  type WrapUpStatus,
} from "@/lib/schools/wrap-up";

export type WrapUpStudent = {
  enrollmentId: string;
  name: string;
};

export function wrapUpStudentList(students: WrapUpStudent[]): {
  rows: WrapUpStudent[];
  outcomes: WrapUpOutcome[];
} {
  const rows = [...students].sort((a, b) => a.name.localeCompare(b.name, "en"));
  return { rows, outcomes: defaultOutcomes(rows.map((s) => s.enrollmentId)) };
}

const OPTIONS: WrapUpStatus[] = ["graduated", "decided_to_leave", "did_not_graduate"];

export function WrapUpScreen({
  programId,
  programName,
  programCode,
  endDate,
  students,
  onCancel,
}: {
  programId: string;
  programName: string;
  programCode: string;
  endDate: string;
  students: WrapUpStudent[];
  onCancel: () => void;
}) {
  const router = useRouter();
  const initial = useMemo(() => wrapUpStudentList(students), [students]);
  const [outcomes, setOutcomes] = useState<Record<string, WrapUpStatus>>(() =>
    Object.fromEntries(initial.outcomes.map((o) => [o.id, o.status]))
  );
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list: WrapUpOutcome[] = initial.rows.map((s) => ({
    id: s.enrollmentId,
    status: outcomes[s.enrollmentId] ?? "graduated",
  }));
  const summary = summarizeOutcomes(list);

  function setStatus(id: string, status: WrapUpStatus) {
    setOutcomes((prev) => ({ ...prev, [id]: status }));
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/schools/enrollments/wrap-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programId, outcomes: list }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "That didn’t work — try again.");
        setBusy(false);
        return;
      }
      onCancel();
      router.refresh();
    } catch {
      setError("That didn’t work — check your connection.");
      setBusy(false);
    }
  }

  return (
    <div className="ffsa-screen">
      <Masthead
        context={`Training / ${programCode}`}
        title="Wrap up this school"
        actions={
          <button type="button" onClick={onCancel} className="inline-flex min-h-11 items-center border border-ink px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone">
            Cancel
          </button>
        }
      />
      <div className="border-b border-rule bg-background px-5 pb-3 md:px-8">
        <span className="font-mono text-[10px] font-bold tracking-[0.14em] text-[color:var(--text-secondary)]">
          {programName.toUpperCase()} · ENDED {formatEndedOn(endDate).toUpperCase()} {endDate.slice(0, 4)}
        </span>
      </div>
      <p className="max-w-3xl px-5 pt-4 text-[14px] text-[color:var(--text-secondary)] md:px-8">
        Everyone who arrived is marked Graduated. Change anyone who left early or didn’t graduate, then confirm.
      </p>
      <div className="px-5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)] md:px-8">
        {summaryLine(summary)}
      </div>

      <ul>
        {initial.rows.map((s) => {
          const status = outcomes[s.enrollmentId] ?? "graduated";
          return (
            <li key={s.enrollmentId} className="flex flex-wrap items-center gap-3 border-b border-rule px-5 py-3 md:flex-nowrap md:px-8">
              <Initials name={s.name} />
              <div className="min-w-0 flex-1 font-semibold">{s.name}</div>
              <div className="flex w-full border border-ink md:w-auto md:shrink-0" role="group" aria-label={`Outcome for ${s.name}`}>
                {OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setStatus(s.enrollmentId, opt)}
                    className={cn(
                      "flex min-h-10 flex-1 items-center justify-center px-1.5 text-center font-mono text-[12px] font-bold uppercase leading-tight tracking-[0.06em] md:flex-none md:px-3",
                      status === opt
                        ? "bg-ink text-white dark:bg-yellow dark:text-ink"
                        : "text-[color:var(--text-secondary)]"
                    )}
                  >
                    {opt === "did_not_graduate" ? (
                      <>
                        Didn’t
                        <br />
                        graduate
                      </>
                    ) : (
                      WRAP_UP_STATUS_LABELS[opt]
                    )}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-ink bg-background px-5 py-3 md:px-8">
        <p className="text-[14px] font-semibold text-[color:var(--text-secondary)]">
          Completion date will be {formatEndedOn(endDate)} {endDate.slice(0, 4)}, the day the school ended.
        </p>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="inline-flex min-h-11 items-center border border-ink bg-ink px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)]"
        >
          Confirm wrap-up
        </button>
      </div>

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/45 md:items-center md:justify-center">
          <div className="w-full border-t border-ink bg-background px-5 py-7 md:w-[480px] md:border md:px-7">
            <h2 className="font-display text-[28px] font-black uppercase leading-[0.95] tracking-[-0.01em]">
              Record these outcomes?
            </h2>
            <p className="mt-3 text-[14px] text-[color:var(--text-secondary)]">
              {confirmCopy(summary, endDate)}
            </p>
            <p className="mt-3 text-[14px] text-[color:var(--text-secondary)]">
              You can change a student later if you need to.
            </p>
            {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
            <div className="mt-6 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => { setConfirming(false); setError(null); }}
                className="inline-flex min-h-11 flex-1 items-center justify-center border border-ink px-3 font-mono text-[9px] font-bold uppercase tracking-[0.14em]"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={confirm}
                className="inline-flex min-h-11 flex-1 items-center justify-center border border-ink bg-ink px-3 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-white"
              >
                {busy ? "Saving…" : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
