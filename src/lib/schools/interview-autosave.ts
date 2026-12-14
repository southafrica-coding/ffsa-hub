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
/** A device copy older than this is dropped, never restored. */
export const DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Another account's copy on this browser is dropped after a day. */
export const OTHER_USER_GRACE_MS = 24 * 60 * 60 * 1000;
export const DRAFT_KEY_PREFIX = "ffsa:interview-notes-draft:v1:";

/** What the server held when this device copy was written. */
export type DraftBaseline = {
  notes: string;
  outcome: InterviewOutcome;
  /** `updated_at` of the reviewer's row, or null when there was no row. */
  updatedAt: string | null;
};

export type LocalInterviewDraft = InterviewFormState & {
  /** When this device last wrote the copy (ms since epoch). */
  savedAt: number;
  /** Absent on copies written before baselines existed: treated as possibly stale. */
  baseline?: DraftBaseline;
};

export type InterviewSaveStatus =
  | "idle" // nothing typed since the last save
  | "unsaved" // typed, kept on this device, not yet on the server
  | "needs_save" // a change autosave will not send (clearing a note or the outcome): tap Save
  | "saving"
  | "saved"
  | "failed" // the server refused or errored
  | "offline" // the request never reached the server
  | "expired" // signed out mid-interview
  | "too_long"
  | "conflict"; // the Hub copy is newer than what this form started from

/** Minimal Storage surface, so tests can pass a Map-backed fake. */
export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> &
  Partial<Pick<Storage, "key" | "length">>;

export function interviewDraftKey(userId: string, applicationId: string): string {
  return `${DRAFT_KEY_PREFIX}${userId}:${applicationId}`;
}

function parseBaseline(value: unknown): DraftBaseline | undefined {
  if (!value || typeof value !== "object") return undefined;
  const b = value as Record<string, unknown>;
  if (typeof b.notes !== "string") return undefined;
  if (b.updatedAt !== null && typeof b.updatedAt !== "string") return undefined;
  return {
    notes: b.notes,
    outcome: isInterviewOutcome(b.outcome) ? b.outcome : "pending",
    updatedAt: (b.updatedAt as string | null) ?? null,
  };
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
    const baseline = parseBaseline(parsed.baseline);
    return baseline
      ? { notes: parsed.notes, outcome, savedAt, baseline }
      : { notes: parsed.notes, outcome, savedAt };
  } catch {
    return null;
  }
}

export function isDraftExpired(local: LocalInterviewDraft, now: number): boolean {
  return !local.savedAt || now - local.savedAt > DRAFT_TTL_MS;
}

/** False when the browser refused (private mode, quota). The caller says so. */
export function writeLocalDraft(
  storage: DraftStorage | null | undefined,
  key: string,
  form: InterviewFormState,
  now: number,
  baseline?: DraftBaseline
): boolean {
  if (!storage) return false;
  try {
    const value: LocalInterviewDraft = {
      notes: form.notes,
      outcome: form.outcome,
      savedAt: now,
      ...(baseline ? { baseline } : {}),
    };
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

function draftKeysIn(storage: DraftStorage): string[] {
  if (typeof storage.length !== "number" || typeof storage.key !== "function") return [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(DRAFT_KEY_PREFIX)) keys.push(k);
    }
  } catch {
    return [];
  }
  return keys;
}

/**
 * On mount: drop copies past the TTL, unreadable ones, and other accounts'
 * copies once they are a day old. The signed-in reviewer's recent copies stay.
 * Returns the keys removed.
 */
export function sweepLocalDrafts(
  storage: DraftStorage | null | undefined,
  userId: string,
  now: number
): string[] {
  if (!storage) return [];
  const removed: string[] = [];
  for (const key of draftKeysIn(storage)) {
    const owner = key.slice(DRAFT_KEY_PREFIX.length).split(":")[0];
    const local = readLocalDraft(storage, key);
    const drop =
      !local ||
      isDraftExpired(local, now) ||
      (owner !== userId && now - local.savedAt > OTHER_USER_GRACE_MS);
    if (drop) {
      clearLocalDraft(storage, key);
      removed.push(key);
    }
  }
  return removed;
}

/** Copies on this browser that never reached the Hub (any account), for the sign-out warning. */
export function countUnsyncedDrafts(storage: DraftStorage | null | undefined, now: number): number {
  if (!storage) return 0;
  let n = 0;
  for (const key of draftKeysIn(storage)) {
    const local = readLocalDraft(storage, key);
    if (local && !isDraftExpired(local, now) && local.notes.trim() !== "") n += 1;
  }
  return n;
}

/** The server trims notes, so trailing spaces while typing are not a change. */
export function sameInterviewForm(a: InterviewFormState, b: InterviewFormState): boolean {
  return a.notes.trim() === b.notes.trim() && a.outcome === b.outcome;
}

export function hasUnsavedInterview(draft: InterviewDraft): boolean {
  return !sameInterviewForm(draft, { notes: draft.baselineNotes, outcome: draft.baselineOutcome });
}

export type ServerRow = { notes: string; outcome: InterviewOutcome; updatedAt: string | null };

/** Same moment whatever the timestamp format (Postgres +00:00 vs ISO Z). */
export function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a == null || b == null) return (a ?? null) === (b ?? null);
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isFinite(x) && Number.isFinite(y) && x === y;
}

/** The server row is still exactly what this device copy was written against. */
export function serverMatchesBaseline(baseline: DraftBaseline | undefined, server: ServerRow): boolean {
  if (!baseline) return false;
  return (
    sameInstant(baseline.updatedAt, server.updatedAt) &&
    sameInterviewForm(
      { notes: baseline.notes, outcome: baseline.outcome },
      { notes: server.notes, outcome: server.outcome }
    )
  );
}

export type RestoreDecision =
  | { kind: "none" } // nothing to restore: the copy matches the Hub, is empty, or expired
  | { kind: "restore" } // the Hub is unchanged since the copy was written: put it back
  | { kind: "conflict" }; // the Hub moved on (or the copy has no baseline): reviewer chooses

/**
 * A device copy is put back silently only when the Hub row is still what the
 * copy was written against. If the Hub has newer notes, or the copy cannot say
 * what it was written against, nothing is put on screen or autosaved until the
 * reviewer chooses. An empty copy never replaces a saved note, and an expired
 * one is ignored.
 */
export function decideRestore(
  local: LocalInterviewDraft | null,
  server: ServerRow,
  now: number
): RestoreDecision {
  if (!local) return { kind: "none" };
  if (isDraftExpired(local, now)) return { kind: "none" };
  if (sameInterviewForm(local, server)) return { kind: "none" };
  if (local.notes.trim() === "" && local.outcome === "pending") return { kind: "none" };
  return serverMatchesBaseline(local.baseline, server) ? { kind: "restore" } : { kind: "conflict" };
}

export type AutosavePlan = {
  body: Omit<InterviewSaveRequest, "expected_updated_at">;
  /** What the server will hold if this lands. The screen may differ (see below). */
  sent: InterviewFormState;
} | null;

/**
 * What a timer, blur or tab-hide saves. Autosave only ever adds or edits: it
 * never clears a stored note, and never clears a stored outcome. Notes typed
 * under "No decision yet" are sent with the stored outcome kept, so they do
 * save; the "No decision yet" itself waits for the Save button. Returns null
 * when there is nothing autosave may send.
 */
export function planAutosave(applicationId: string, draft: InterviewDraft): AutosavePlan {
  if (!hasUnsavedInterview(draft)) return null;
  if (draft.notes.trim().length > NOTES_MAX) return null;
  const flags = interviewClearFlags(draft);
  if (flags.clear_notes) return null;
  const outcome = flags.clear_outcome ? draft.baselineOutcome : draft.outcome;
  const notesChanged = draft.notes.trim() !== draft.baselineNotes.trim();
  if (!notesChanged && outcome === draft.baselineOutcome) return null;
  return {
    body: {
      response_id: applicationId,
      notes: draft.notes.trim(),
      interview_outcome: outcome,
      clear_outcome: false,
      clear_notes: false,
    },
    sent: { notes: draft.notes, outcome },
  };
}

export function canAutosaveInterview(draft: InterviewDraft): boolean {
  return planAutosave(draft.applicationId ?? "", draft) !== null;
}

/** Unsaved, within limits, and waiting on the Save button rather than on a timer. */
export function needsSaveButton(draft: InterviewDraft): boolean {
  return (
    hasUnsavedInterview(draft) &&
    draft.notes.trim().length <= NOTES_MAX &&
    planAutosave(draft.applicationId ?? "", draft) === null
  );
}

export type InterviewSaveRequest = {
  response_id: string;
  notes: string;
  interview_outcome: InterviewOutcome;
  clear_outcome: boolean;
  clear_notes: boolean;
  /** `updated_at` this form last saw for the row; null = no row. A mismatch is a 409. */
  expected_updated_at: string | null;
};

/** The Save button: sends clears too. */
export function interviewSaveRequest(
  applicationId: string,
  draft: InterviewDraft,
  expectedUpdatedAt: string | null
): InterviewSaveRequest {
  const flags = interviewClearFlags(draft);
  return {
    response_id: applicationId,
    notes: draft.notes.trim(),
    interview_outcome: draft.outcome,
    clear_outcome: flags.clear_outcome,
    clear_notes: flags.clear_notes,
    expected_updated_at: expectedUpdatedAt,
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
  opts: {
    savedAt?: Date | null;
    error?: string | null;
    localOk?: boolean;
    /** For needs_save: what is waiting on the Save button. */
    waitingOn?: "note" | "outcome" | "both" | null;
  } = {}
): string {
  const kept = opts.localOk === false ? "" : " Your notes are kept on this device.";
  switch (status) {
    case "idle":
      return "";
    case "unsaved":
      return opts.localOk === false
        ? "Not saved yet — this browser can't keep a copy, so tap Save."
        : "Kept on this device · saving soon";
    case "needs_save": {
      const what =
        opts.waitingOn === "note"
          ? "clearing the note"
          : opts.waitingOn === "both"
            ? "clearing the note and the decision"
            : "“No decision yet”";
      return `Not saved to the Hub: tap Save to confirm ${what}. Autosave never clears what is already saved.${kept}`;
    }
    case "conflict":
      return "Newer notes are on the Hub. Choose which copy to keep. Autosave is paused and nothing has been overwritten.";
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

/** Which clear is waiting on the Save button (for the status line). */
export function waitingOnSaveButton(draft: InterviewDraft): "note" | "outcome" | "both" | null {
  const flags = interviewClearFlags(draft);
  if (flags.clear_notes && flags.clear_outcome) return "both";
  if (flags.clear_notes) return "note";
  if (flags.clear_outcome) return "outcome";
  return null;
}

/** The two copies a reviewer chooses between. */
export type InterviewConflict = {
  /** What this device holds. */
  device: InterviewFormState;
  /** When the device copy was typed (ms since epoch), if known. */
  deviceSavedAt: number | null;
  /** What the Hub holds now. */
  hub: ServerRow;
};

export type ConflictChoice = "hub" | "device" | "both";

export const APPEND_DIVIDER = "\n\n— typed on this device —\n";

/**
 * The form after the reviewer chooses. The baseline is always the Hub row, so
 * the next save is checked against what is really stored now.
 *  - hub:    the Hub copy; the device copy is dropped.
 *  - device: the device text goes over the Hub copy, on purpose.
 *  - both:   the Hub text, then the device text under a divider. The outcome is the Hub's.
 */
export function draftAfterConflictChoice(
  applicationId: string | null,
  conflict: InterviewConflict,
  choice: ConflictChoice
): InterviewDraft {
  const base = {
    applicationId,
    baselineNotes: conflict.hub.notes,
    baselineOutcome: conflict.hub.outcome,
  };
  if (choice === "hub") return { ...base, notes: conflict.hub.notes, outcome: conflict.hub.outcome };
  if (choice === "device") return { ...base, notes: conflict.device.notes, outcome: conflict.device.outcome };
  const hubText = conflict.hub.notes.trim();
  const deviceText = conflict.device.notes.trim();
  const notes =
    !hubText ? deviceText : !deviceText || hubText.includes(deviceText) ? hubText : `${hubText}${APPEND_DIVIDER}${deviceText}`;
  return { ...base, notes, outcome: conflict.hub.outcome };
}
