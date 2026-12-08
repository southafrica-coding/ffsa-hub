"use client";

import { cn } from "@/lib/utils/cn";
import type { InterviewAutosave } from "@/components/schools/use-interview-autosave";

const TONE: Record<InterviewAutosave["status"], "quiet" | "ok" | "warn" | "error"> = {
  idle: "quiet",
  unsaved: "quiet",
  saving: "quiet",
  saved: "ok",
  offline: "warn",
  expired: "error",
  failed: "error",
  too_long: "error",
};

/**
 * One line under the interview notes: kept on this device / saving / saved /
 * why it did not save. The failures say the text is still here.
 */
export function InterviewSaveStatus({ autosave, className }: { autosave: InterviewAutosave; className?: string }) {
  const tone = TONE[autosave.status];
  return (
    <div className={cn("mt-2 space-y-2", className)}>
      {autosave.restoredAt && (
        <div
          role="status"
          data-testid="interview-restored-notice"
          className="flex items-start justify-between gap-3 border border-ink bg-[color:var(--yellow-dim,#fff6cc)] px-3 py-2"
        >
          <p className="text-[13px] leading-[1.4] text-ink">
            Restored unsaved notes from this device (
            {autosave.restoredAt.toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })}
            ). They save to the Hub automatically.
          </p>
          <button
            type="button"
            onClick={autosave.dismissRestored}
            className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink underline"
          >
            OK
          </button>
        </div>
      )}
      {autosave.statusText && (
        <p
          role={tone === "error" || tone === "warn" ? "alert" : "status"}
          aria-live="polite"
          data-testid="interview-save-status"
          data-status={autosave.status}
          className={cn(
            "text-[13px] leading-[1.4]",
            tone === "quiet" && "text-[color:var(--text-secondary,#555)]",
            tone === "ok" && "text-[color:var(--green-text,#1d6b3a)]",
            tone === "warn" && "font-medium text-[color:var(--text-primary,#111)]",
            tone === "error" && "font-medium text-destructive"
          )}
        >
          {autosave.statusText}
        </p>
      )}
    </div>
  );
}
