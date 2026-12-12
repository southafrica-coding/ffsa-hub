"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AUTOSAVE_INTERVAL_MS,
  LOCAL_WRITE_DEBOUNCE_MS,
  NOTES_MAX,
  clearLocalDraft,
  decideRestore,
  draftAfterConflictChoice,
  draftAfterSave,
  hasUnsavedInterview,
  interviewDraftKey,
  interviewSaveRequest,
  interviewStatusText,
  needsSaveButton,
  planAutosave,
  readLocalDraft,
  statusForFailedSave,
  sweepLocalDrafts,
  waitingOnSaveButton,
  writeLocalDraft,
  type ConflictChoice,
  type DraftBaseline,
  type DraftStorage,
  type InterviewConflict,
  type InterviewSaveRequest,
  type InterviewSaveStatus,
} from "@/lib/schools/interview-autosave";
import {
  interviewFormFromReview,
  type InterviewDraft,
  type InterviewFormState,
} from "@/lib/schools/interview-review-form";

type SaveMode = "manual" | "auto" | "hidden";

export type InterviewAutosave = {
  status: InterviewSaveStatus;
  statusText: string;
  /** Set when a copy from this device was put back into the form. */
  restoredAt: Date | null;
  dismissRestored: () => void;
  /** Set when the Hub has newer notes than this form started from. Autosave is paused. */
  conflict: InterviewConflict | null;
  chooseConflict: (choice: ConflictChoice) => void;
  saving: boolean;
  /** True while there is text the server has not confirmed. */
  unsaved: boolean;
  /** Call from the textarea / select blur. */
  flush: () => void;
  /** The Save button. Sends clears too. Resolves true once the server confirmed. */
  saveNow: () => Promise<boolean>;
};

function browserStorage(): DraftStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function updatedAtOf(review: unknown): string | null {
  if (review && typeof review === "object") {
    const value = (review as { updated_at?: unknown }).updated_at;
    if (typeof value === "string") return value;
  }
  return null;
}

/**
 * Keeps one reviewer's interview notes for one application safe: a device copy
 * in localStorage and a server copy via PUT /api/schools/applications/reviews.
 * The form state stays with the caller; this reads it through `draft` and
 * writes back through `onRestore` / `onSaved`.
 *
 * Every save names the row version it started from (`expected_updated_at`).
 * If the Hub moved on (another device, another tab) the server answers 409,
 * autosave pauses, and the reviewer chooses which copy to keep. A device copy
 * is restored silently only when the Hub still matches what it was written
 * against.
 */
export function useInterviewAutosave({
  userId,
  applicationId,
  ready,
  draft,
  serverUpdatedAt,
  onRestore,
  onSaved,
  storage,
  fetchImpl,
}: {
  userId: string | null | undefined;
  applicationId: string | null | undefined;
  /** False until the saved row is on screen. Nothing is restored or sent before. */
  ready: boolean;
  draft: InterviewDraft;
  /** `updated_at` of this reviewer's row as loaded (null = no row yet). Read once it is `ready`. */
  serverUpdatedAt: string | null;
  onRestore: (form: InterviewFormState) => void;
  /**
   * The form after a confirmed save or after the reviewer resolved a conflict,
   * plus the stored row (`updated_at`, `notes`, `interview_outcome`).
   */
  onSaved: (next: InterviewDraft, review: unknown) => void;
  storage?: DraftStorage | null;
  fetchImpl?: typeof fetch;
}): InterviewAutosave {
  const key = userId && applicationId ? interviewDraftKey(userId, applicationId) : null;
  const store = storage === undefined ? browserStorage() : storage;

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const keyRef = useRef(key);
  keyRef.current = key;
  const storeRef = useRef(store);
  storeRef.current = store;
  const fetchRef = useRef(fetchImpl);
  fetchRef.current = fetchImpl;
  const propUpdatedAtRef = useRef(serverUpdatedAt);
  propUpdatedAtRef.current = serverUpdatedAt;
  /** The row version the next save is checked against. */
  const knownUpdatedAt = useRef<string | null>(serverUpdatedAt);

  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const [restoredAt, setRestoredAt] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ status: InterviewSaveStatus; error: string | null } | null>(
    null
  );
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [localOk, setLocalOk] = useState(true);
  const [conflict, setConflictState] = useState<InterviewConflict | null>(null);
  const conflictRef = useRef<InterviewConflict | null>(null);
  const setConflict = useCallback((next: InterviewConflict | null) => {
    conflictRef.current = next;
    setConflictState(next);
  }, []);
  const inFlight = useRef<Promise<boolean> | null>(null);

  // Housekeeping: expired copies, and other accounts' copies a day old.
  useEffect(() => {
    if (!store || !userId) return;
    sweepLocalDrafts(store, userId, Date.now());
  }, [store, userId]);

  // A new application (or reviewer) starts clean.
  useEffect(() => {
    setRestoredAt(null);
    setFailure(null);
    setSavedAt(null);
    setConflict(null);
    setCheckedKey(null);
  }, [key, setConflict]);

  // Decide what to do with the device copy, once the saved row is on screen.
  useEffect(() => {
    if (!key || !ready || checkedKey === key) return;
    knownUpdatedAt.current = propUpdatedAtRef.current;
    const local = readLocalDraft(store, key);
    const server = {
      notes: draftRef.current.baselineNotes,
      outcome: draftRef.current.baselineOutcome,
      updatedAt: propUpdatedAtRef.current,
    };
    const decision = decideRestore(local, server, Date.now());
    if (decision.kind === "restore" && local) {
      onRestoreRef.current({ notes: local.notes, outcome: local.outcome });
      setRestoredAt(new Date(local.savedAt || Date.now()));
    } else if (decision.kind === "conflict" && local) {
      // Keep the device copy exactly as it is; the Hub copy stays on screen.
      setConflict({
        device: { notes: local.notes, outcome: local.outcome },
        deviceSavedAt: local.savedAt || null,
        hub: server,
      });
    } else if (local) {
      clearLocalDraft(store, key);
    }
    setCheckedKey(key);
  }, [key, ready, checkedKey, store, setConflict]);

  const active = !!key && ready && checkedKey === key;
  const unsaved = active && hasUnsavedInterview(draft);

  // A newer row arriving from the page (another tab saved, the list refreshed)
  // while nothing here is unsaved becomes the version the next save is checked
  // against. While there are unsaved edits it does not: that is a conflict.
  useEffect(() => {
    if (!active || conflictRef.current || inFlight.current) return;
    if (hasUnsavedInterview(draftRef.current)) return;
    knownUpdatedAt.current = serverUpdatedAt;
  }, [active, serverUpdatedAt]);

  const baselineNow = useCallback((): DraftBaseline => {
    const d = draftRef.current;
    return { notes: d.baselineNotes, outcome: d.baselineOutcome, updatedAt: knownUpdatedAt.current };
  }, []);

  // Device copy, a moment after each change. Matching the server means there
  // is nothing to keep. While a conflict is open the stored copy is left alone.
  const pendingWrite = useRef<{ key: string; form: InterviewFormState } | null>(null);
  const flushPendingWrite = useCallback(() => {
    const pending = pendingWrite.current;
    if (!pending || conflictRef.current) return;
    pendingWrite.current = null;
    setLocalOk(writeLocalDraft(storeRef.current, pending.key, pending.form, Date.now(), baselineNow()));
  }, [baselineNow]);

  useEffect(() => {
    if (!active || !key || conflict) return;
    if (!hasUnsavedInterview(draft)) {
      pendingWrite.current = null;
      clearLocalDraft(store, key);
      return;
    }
    pendingWrite.current = { key, form: { notes: draft.notes, outcome: draft.outcome } };
    const timer = window.setTimeout(flushPendingWrite, LOCAL_WRITE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, key, store, draft, conflict, flushPendingWrite]);

  // Leaving this application, or the screen going away, must not drop the
  // last keystrokes still waiting on the debounce.
  useEffect(() => flushPendingWrite, [key, flushPendingWrite]);

  const save = useCallback(async (mode: SaveMode): Promise<boolean> => {
    const saveKey = keyRef.current;
    if (!saveKey || !applicationId) return false;
    if (conflictRef.current) return false;
    if (mode !== "manual" && planAutosave(applicationId, draftRef.current) === null) return false;
    if (draftRef.current.notes.trim().length > NOTES_MAX) {
      flushPendingWrite();
      return false;
    }
    if (inFlight.current) {
      // One request at a time. A manual tap waits for the one in flight, then
      // sends whatever is on screen now.
      if (mode !== "manual") return false;
      await inFlight.current.catch(() => false);
      if (conflictRef.current) return false;
    }

    const run = (async () => {
      const latest = draftRef.current;
      let body: InterviewSaveRequest;
      let sent: InterviewFormState;
      if (mode === "manual") {
        body = interviewSaveRequest(applicationId, latest, knownUpdatedAt.current);
        sent = { notes: latest.notes, outcome: latest.outcome };
      } else {
        const plan = planAutosave(applicationId, latest);
        if (!plan) return false;
        body = { ...plan.body, expected_updated_at: knownUpdatedAt.current };
        sent = plan.sent;
      }
      if (hasUnsavedInterview(latest)) {
        setLocalOk(
          writeLocalDraft(
            storeRef.current,
            saveKey,
            { notes: latest.notes, outcome: latest.outcome },
            Date.now(),
            baselineNow()
          )
        );
      }
      setSaving(true);
      let res: Response;
      try {
        res = await (fetchRef.current ?? fetch)("/api/schools/applications/reviews", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          keepalive: mode === "hidden",
        });
      } catch {
        setFailure({ status: statusForFailedSave(null), error: null });
        return false;
      } finally {
        setSaving(false);
      }
      const data = (await res.json().catch(() => null)) as {
        review?: unknown;
        current?: unknown;
        error?: string;
      } | null;

      if (res.status === 409 && data?.current && typeof data.current === "object") {
        // The Hub has newer notes than this form started from. Nothing was written.
        if (keyRef.current !== saveKey) return false;
        const hubForm = interviewFormFromReview(data.current);
        setFailure(null);
        setConflict({
          device: { notes: latest.notes, outcome: latest.outcome },
          deviceSavedAt: Date.now(),
          hub: { notes: hubForm.notes, outcome: hubForm.outcome, updatedAt: updatedAtOf(data.current) },
        });
        return false;
      }
      if (!res.ok || !data || !data.review) {
        // A 200 without the stored row (an HTML page, a proxy) is not a save.
        const status = res.ok ? "failed" : statusForFailedSave(res.status);
        setFailure({ status, error: data?.error ?? null });
        return false;
      }
      const stored = interviewFormFromReview(data.review);
      if (keyRef.current !== saveKey) {
        // The reviewer moved on. The server has it; drop the device copy if it matches.
        const local = readLocalDraft(storeRef.current, saveKey);
        if (!local || (local.notes.trim() === stored.notes.trim() && local.outcome === stored.outcome)) {
          clearLocalDraft(storeRef.current, saveKey);
        }
        return true;
      }
      knownUpdatedAt.current = updatedAtOf(data.review);
      const next = draftAfterSave(draftRef.current, sent, stored);
      draftRef.current = next;
      if (hasUnsavedInterview(next)) {
        writeLocalDraft(
          storeRef.current,
          saveKey,
          { notes: next.notes, outcome: next.outcome },
          Date.now(),
          baselineNow()
        );
      } else {
        clearLocalDraft(storeRef.current, saveKey);
      }
      setFailure(null);
      setSavedAt(new Date());
      setRestoredAt(null);
      onSavedRef.current(next, data.review);
      return true;
    })();
    inFlight.current = run;
    try {
      return await run;
    } finally {
      if (inFlight.current === run) inFlight.current = null;
    }
  }, [applicationId, flushPendingWrite, baselineNow, setConflict]);

  // Server copy on a timer while there are changes. Retries after a failure too,
  // so signing in again in another tab is enough. Paused during a conflict.
  useEffect(() => {
    if (!active || conflict) return;
    const timer = window.setInterval(() => {
      void save("auto");
    }, AUTOSAVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [active, conflict, save]);

  // Phone locked, app switched, tab closing: keep both copies.
  useEffect(() => {
    if (!active || !key) return;
    function stash() {
      const current = draftRef.current;
      if (!hasUnsavedInterview(current) || conflictRef.current) return;
      pendingWrite.current = null;
      writeLocalDraft(
        storeRef.current,
        key!,
        { notes: current.notes, outcome: current.outcome },
        Date.now(),
        baselineNow()
      );
      void save("hidden");
    }
    function onVisibility() {
      if (document.visibilityState === "hidden") stash();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stash);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stash);
    };
  }, [active, key, save, baselineNow]);

  const chooseConflict = useCallback(
    (choice: ConflictChoice) => {
      const open = conflictRef.current;
      const saveKey = keyRef.current;
      if (!open || !saveKey) return;
      const next = draftAfterConflictChoice(draftRef.current.applicationId, open, choice);
      knownUpdatedAt.current = open.hub.updatedAt;
      draftRef.current = next;
      setConflict(null);
      setFailure(null);
      setRestoredAt(null);
      if (hasUnsavedInterview(next)) {
        // Still the only copy of the device text: re-stamp it against the Hub row it now sits on.
        writeLocalDraft(
          storeRef.current,
          saveKey,
          { notes: next.notes, outcome: next.outcome },
          Date.now(),
          { notes: open.hub.notes, outcome: open.hub.outcome, updatedAt: open.hub.updatedAt }
        );
      } else {
        clearLocalDraft(storeRef.current, saveKey);
      }
      onSavedRef.current(next, {
        notes: open.hub.notes,
        interview_outcome: open.hub.outcome,
        updated_at: open.hub.updatedAt,
      });
    },
    [setConflict]
  );

  const flush = useCallback(() => {
    void save("auto");
  }, [save]);
  const saveNow = useCallback(() => save("manual"), [save]);
  const dismissRestored = useCallback(() => setRestoredAt(null), []);

  let status: InterviewSaveStatus = "idle";
  if (conflict) status = "conflict";
  else if (saving) status = "saving";
  else if (unsaved && draft.notes.trim().length > NOTES_MAX) status = "too_long";
  else if (failure && unsaved) status = failure.status;
  else if (unsaved && needsSaveButton(draft)) status = "needs_save";
  else if (unsaved) status = "unsaved";
  else if (savedAt) status = "saved";

  return {
    status,
    statusText: interviewStatusText(status, {
      savedAt,
      error: failure?.error,
      localOk,
      waitingOn: waitingOnSaveButton(draft),
    }),
    restoredAt,
    dismissRestored,
    conflict,
    chooseConflict,
    saving,
    unsaved,
    flush,
    saveNow,
  };
}
