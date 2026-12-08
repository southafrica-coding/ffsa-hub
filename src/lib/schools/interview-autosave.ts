import { isInterviewOutcome, type InterviewOutcome } from "@/lib/schools/interview-outcomes";
import {
  interviewClearFlags,
  type InterviewDraft,
  type InterviewFormState,
} from "@/lib/schools/interview-review-form";

// Interview notes are typed live, during the interview, often on a phone.
// They must survive a reload, a crash, a lost signal and an expired sign-in.
// Two copies keep them:
//   1. this device — localStorage, written a moment after each keystroke and
//      removed only once the server has confirmed the same text;
//   2. the server — the existing PUT /api/schools/applications/reviews,
//      sent on blur, every AUTOSAVE_INTERVAL_MS while there are changes, when
//      the tab is hidden, and from the Save button.
// Everything here is pure so it can be tested without a browser.

export const NOTES_MAX = 8000;
export const LOCAL_WRITE_DEBOUNCE_MS = 600;
export const AUTOSAVE_INTERVAL_MS = 25_000;
const KEY_PREFIX = "ffsa:interview-notes-draft:v1";

export type LocalInterviewDraft = InterviewFormState & {
  /** When this device last wrote the copy (ms since epoch). */
  savedAt: number;
};

export type InterviewSaveStatus =
  | "idle" // nothing typed since the last save
  | "unsaved" // typed, kept on this device, not yet on the server
  | "saving"
  | "saved"
  | "failed" // the server refused or errored
  | "offline" // the request never reached the server
  | "expired" // signed out mid-interview
  | "too_long";

/** Minimal Storage surface, so tests can pass a Map-backed fake. */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function interviewDraftKey(userId: string, applicationId: string): string {
  return `${KEY_PREFIX}:${userId}:${applicationId}`;
}

export function readLocalDraft(
  storage: DraftStorage | null | undefined,
  key: string
): LocalInterviewDraft | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.notes !== "string") return null;
    const outcome: InterviewOutcome = isInterviewOutcome(parsed.outcome) ? parsed.outcome : "pending";
    const savedAt = typeof parsed.savedAt === "number" ? parsed.savedAt : 0;
    return { notes: parsed.notes, outcome, savedAt };
  } catch {
    return null;
  }
}

/** False when the browser refused (private mode, quota). The caller says so. */
export function writeLocalDraft(
  storage: DraftStorage | null | undefined,
  key: string,
  form: InterviewFormState,
  now: number
): boolean {
  if (!storage) return false;
  try {
    const value: LocalInterviewDraft = { notes: form.notes, outcome: form.outcome, savedAt: now };
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function clearLocalDraft(storage: DraftStorage | null | undefined, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to do: the next confirmed save tries again.
  }
}

/** The server trims notes, so trailing spaces while typing are not a change. */
export function sameInterviewForm(a: InterviewFormState, b: InterviewFormState): boolean {
  return a.notes.trim() === b.notes.trim() && a.outcome === b.outcome;
}

export function hasUnsavedInterview(draft: InterviewDraft): boolean {
  return !sameInterviewForm(draft, { notes: draft.baselineNotes, outcome: draft.baselineOutcome });
}

/**
 * A device copy that differs from what the server holds is restored. One that
 * matches it is stale and can go. An empty device copy never replaces a saved
 * note: blanking a note is an explicit Save, not something to replay.
 */
export function shouldRestoreLocalDraft(
  local: LocalInterviewDraft | null,
  saved: InterviewFormState
): boolean {
  if (!local) return false;
  if (sameInterviewForm(local, saved)) return false;
  if (local.notes.trim() === "" && local.outcome === "pending") return false;
  return true;
}

/**
 * Automatic saves only ever add. Clearing a stored note or outcome needs the
 * Save button, so an accidental select-all-delete is never sent on a timer.
 */
export function canAutosaveInterview(draft: InterviewDraft): boolean {
  if (!hasUnsavedInterview(draft)) return false;
  if (draft.notes.trim().length > NOTES_MAX) return false;
  const flags = interviewClearFlags(draft);
  return !flags.clear_notes && !flags.clear_outcome;
}

export type InterviewSaveRequest = {
  response_id: string;
  notes: string;
  interview_outcome: InterviewOutcome;
  clear_outcome: boolean;
  clear_notes: boolean;
};

export function interviewSaveRequest(applicationId: string, draft: InterviewDraft): InterviewSaveRequest {
  const flags = interviewClearFlags(draft);
  return {
    response_id: applicationId,
    notes: draft.notes.trim(),
    interview_outcome: draft.outcome,
    clear_outcome: flags.clear_outcome,
    clear_notes: flags.clear_notes,
  };
}

/** HTTP result → what the reviewer is told. The text stays on screen either way. */
export function statusForFailedSave(httpStatus: number | null): InterviewSaveStatus {
  if (httpStatus === null) return "offline";
  if (httpStatus === 401) return "expired";
  return "failed";
}

export function interviewStatusText(
  status: InterviewSaveStatus,
  opts: { savedAt?: Date | null; error?: string | null; localOk?: boolean } = {}
): string {
  const kept = opts.localOk === false ? "" : " Your notes are kept on this device.";
  switch (status) {
    case "idle":
      return "";
    case "unsaved":
      return opts.localOk === false
        ? "Not saved yet — this browser can't keep a copy, so tap Save."
        : "Kept on this device · saving soon";
    case "saving":
      return "Saving…";
    case "saved":
      return opts.savedAt ? `Saved ${formatClock(opts.savedAt)}` : "Saved";
    case "offline":
      return `No connection — not saved to the Hub yet.${kept} It will retry.`;
    case "expired":
      return `Your sign-in has expired, so this was not saved.${kept} Sign in again in a new tab, then tap Save.`;
    case "too_long":
      return `Notes are over ${NOTES_MAX.toLocaleString("en-ZA")} characters. Shorten them to save.`;
    case "failed": {
      const reason = (opts.error || "Could not save the interview notes").replace(/[.\s]+$/, "");
      return `${reason}.${kept}`;
    }
  }
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });
}

/**
 * After a save lands. If the reviewer kept typing while it was in flight, the
 * newer text stays on screen and only the baseline moves to what the server
 * stored. Otherwise the form becomes the stored row.
 */
export function draftAfterSave(
  current: InterviewDraft,
  sent: InterviewFormState,
  stored: InterviewFormState
): InterviewDraft {
  const typedSince = !sameInterviewForm(current, sent);
  if (typedSince) {
    return { ...current, baselineNotes: stored.notes, baselineOutcome: stored.outcome };
  }
  return {
    applicationId: current.applicationId,
    // Keep the reviewer's exact text (a trailing space mid-sentence) when it
    // is what the server stored, so an autosave never moves the cursor.
    notes: current.notes.trim() === stored.notes.trim() ? current.notes : stored.notes,
    outcome: stored.outcome,
    baselineNotes: stored.notes,
    baselineOutcome: stored.outcome,
  };
}
