"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AUTOSAVE_INTERVAL_MS,
  LOCAL_WRITE_DEBOUNCE_MS,
  NOTES_MAX,
  canAutosaveInterview,
  clearLocalDraft,
  draftAfterSave,
  hasUnsavedInterview,
  interviewDraftKey,
  interviewSaveRequest,
  interviewStatusText,
  readLocalDraft,
  shouldRestoreLocalDraft,
  statusForFailedSave,
  writeLocalDraft,
  type DraftStorage,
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

/**
 * Keeps one reviewer's interview notes for one application safe: a device copy
 * in localStorage and a server copy via PUT /api/schools/applications/reviews.
 * The form state stays with the caller; this reads it through `draft` and
 * writes back through `onRestore` / `onSaved`.
 */
export function useInterviewAutosave({
  userId,
  applicationId,
  ready,
  draft,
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
  onRestore: (form: InterviewFormState) => void;
  /** The form after a confirmed save, plus the stored row for callers that refetch. */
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

  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const [restoredAt, setRestoredAt] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ status: InterviewSaveStatus; error: string | null } | null>(
    null
  );
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [localOk, setLocalOk] = useState(true);
  const inFlight = useRef<Promise<boolean> | null>(null);

  // A new application (or reviewer) starts clean.
  useEffect(() => {
    setRestoredAt(null);
    setFailure(null);
    setSavedAt(null);
    setCheckedKey(null);
  }, [key]);

  // Put back what this device kept, once the saved row is on screen.
  useEffect(() => {
    if (!key || !ready || checkedKey === key) return;
    const local = readLocalDraft(store, key);
    const saved = { notes: draftRef.current.baselineNotes, outcome: draftRef.current.baselineOutcome };
    if (shouldRestoreLocalDraft(local, saved) && local) {
      onRestoreRef.current({ notes: local.notes, outcome: local.outcome });
      setRestoredAt(new Date(local.savedAt || Date.now()));
    } else if (local) {
      clearLocalDraft(store, key);
    }
    setCheckedKey(key);
  }, [key, ready, checkedKey, store]);

  const active = !!key && ready && checkedKey === key;
  const unsaved = active && hasUnsavedInterview(draft);

  // Device copy, a moment after each change. Matching the server means there
  // is nothing to keep.
  const pendingWrite = useRef<{ key: string; form: InterviewFormState } | null>(null);
  const flushPendingWrite = useCallback(() => {
    const pending = pendingWrite.current;
    if (!pending) return;
    pendingWrite.current = null;
    setLocalOk(writeLocalDraft(storeRef.current, pending.key, pending.form, Date.now()));
  }, []);

  useEffect(() => {
    if (!active || !key) return;
    if (!hasUnsavedInterview(draft)) {
      pendingWrite.current = null;
      clearLocalDraft(store, key);
      return;
    }
    pendingWrite.current = { key, form: { notes: draft.notes, outcome: draft.outcome } };
    const timer = window.setTimeout(flushPendingWrite, LOCAL_WRITE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, key, store, draft, flushPendingWrite]);

  // Leaving this application, or the screen going away, must not drop the
  // last keystrokes still waiting on the debounce.
  useEffect(() => flushPendingWrite, [key, flushPendingWrite]);

  const save = useCallback(async (mode: SaveMode): Promise<boolean> => {
    const saveKey = keyRef.current;
    const current = draftRef.current;
    if (!saveKey || !applicationId) return false;
    if (mode !== "manual" && !canAutosaveInterview(current)) return false;
    if (current.notes.trim().length > NOTES_MAX) {
      flushPendingWrite();
      return false;
    }
    if (inFlight.current) {
      // One request at a time. A manual tap waits for the one in flight, then
      // sends whatever is on screen now.
      if (mode !== "manual") return false;
      await inFlight.current.catch(() => false);
    }

    const run = (async () => {
      const latest = draftRef.current;
      const sent = { notes: latest.notes, outcome: latest.outcome };
      const body = interviewSaveRequest(applicationId, latest);
      if (hasUnsavedInterview(latest)) {
        setLocalOk(writeLocalDraft(storeRef.current, saveKey, sent, Date.now()));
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
      const data = (await res.json().catch(() => null)) as { review?: unknown; error?: string } | null;
      if (!res.ok || !data || !data.review) {
        // A 200 without the stored row (an HTML page, a proxy) is not a save.
        const status = res.ok ? "failed" : statusForFailedSave(res.status);
        setFailure({ status, error: data?.error ?? null });
        return false;
      }
      if (keyRef.current !== saveKey) {
        // The reviewer moved on. The server has it; drop the device copy if it matches.
        const local = readLocalDraft(storeRef.current, saveKey);
        const stored = interviewFormFromReview(data.review);
        if (!local || (local.notes.trim() === stored.notes.trim() && local.outcome === stored.outcome)) {
          clearLocalDraft(storeRef.current, saveKey);
        }
        return true;
      }
      const stored = interviewFormFromReview(data.review);
      const next = draftAfterSave(draftRef.current, sent, stored);
      draftRef.current = next;
      if (hasUnsavedInterview(next)) {
        writeLocalDraft(storeRef.current, saveKey, { notes: next.notes, outcome: next.outcome }, Date.now());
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
  }, [applicationId, flushPendingWrite]);

  // Server copy on a timer while there are changes. Retries after a failure too,
  // so signing in again in another tab is enough.
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      void save("auto");
    }, AUTOSAVE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [active, save]);

  // Phone locked, app switched, tab closing: keep both copies.
  useEffect(() => {
    if (!active || !key) return;
    function stash() {
      const current = draftRef.current;
      if (!hasUnsavedInterview(current)) return;
      pendingWrite.current = null;
      writeLocalDraft(storeRef.current, key!, { notes: current.notes, outcome: current.outcome }, Date.now());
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
  }, [active, key, save]);

  const flush = useCallback(() => {
    void save("auto");
  }, [save]);
  const saveNow = useCallback(() => save("manual"), [save]);
  const dismissRestored = useCallback(() => setRestoredAt(null), []);

  let status: InterviewSaveStatus = "idle";
  if (saving) status = "saving";
  else if (unsaved && draft.notes.trim().length > NOTES_MAX) status = "too_long";
  else if (failure && unsaved) status = failure.status;
  else if (unsaved) status = "unsaved";
  else if (savedAt) status = "saved";

  return {
    status,
    statusText: interviewStatusText(status, { savedAt, error: failure?.error, localOk }),
    restoredAt,
    dismissRestored,
    saving,
    unsaved,
    flush,
    saveNow,
  };
}
