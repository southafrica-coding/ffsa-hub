"use client";

import { cn } from "@/lib/utils/cn";
import type { InterviewAutosave } from "@/components/schools/use-interview-autosave";

const TONE: Record<InterviewAutosave["status"], "quiet" | "ok" | "warn" | "error"> = {
  idle: "quiet",
  unsaved: "quiet",
  needs_save: "warn",
  conflict: "warn",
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
      {autosave.conflict && <ConflictChooser autosave={autosave} />}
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
            className="-my-2 -mr-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center px-2 font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-ink underline"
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

function clock(ms: number | null | undefined): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString("en-ZA", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function CopyPreview({ label, when, text }: { label: string; when: string; text: string }) {
  return (
    <div className="border border-ink bg-white">
      <div className="flex items-baseline justify-between gap-2 border-b border-rule px-3 py-1.5">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink">{label}</span>
        <span className="font-mono text-[10px] text-[color:var(--text-secondary,#555)]">{when}</span>
      </div>
      <p className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2 text-[13px] leading-[1.45] text-ink">
        {text.trim() || "No written notes."}
      </p>
    </div>
  );
}

const CHOICE_BUTTON =
  "inline-flex min-h-[44px] w-full items-center justify-center border border-ink px-3 text-[12px] font-bold uppercase tracking-[0.1em]";

/**
 * Shown when the Hub holds newer notes than this form started from: another
 * device or tab saved, or an old copy on this phone is behind. Nothing is
 * overwritten and autosave is paused until the reviewer picks a copy.
 */
function ConflictChooser({ autosave }: { autosave: InterviewAutosave }) {
  const conflict = autosave.conflict!;
  return (
    <div
      role="alertdialog"
      aria-label="Choose which notes to keep"
      data-testid="interview-conflict"
      className="space-y-3 border-2 border-ink bg-[color:var(--yellow-dim,#fff6cc)] p-3"
    >
      <div>
        <p className="text-[14px] font-bold text-ink">Notes on this device differ from the newer Hub copy</p>
        <p className="mt-0.5 text-[13px] leading-[1.4] text-ink">
          Nothing has been overwritten. Choose which to keep; the other is dropped.
        </p>
      </div>
      <CopyPreview label="Hub copy" when="saved on the Hub" text={conflict.hub.notes} />
      <CopyPreview label="This device" when={clock(conflict.deviceSavedAt)} text={conflict.device.notes} />
      <div className="grid gap-2">
        <button
          type="button"
          data-testid="conflict-keep-hub"
          onClick={() => autosave.chooseConflict("hub")}
          className={cn(CHOICE_BUTTON, "bg-ink text-white")}
        >
          Keep Hub copy
        </button>
        <button
          type="button"
          data-testid="conflict-use-device"
          onClick={() => autosave.chooseConflict("device")}
          className={cn(CHOICE_BUTTON, "bg-white text-ink")}
        >
          Use this device’s copy
        </button>
        <button
          type="button"
          data-testid="conflict-both"
          onClick={() => autosave.chooseConflict("both")}
          className={cn(CHOICE_BUTTON, "bg-white text-ink")}
        >
          Keep both (add device text under the Hub text)
        </button>
      </div>
    </div>
  );
}
