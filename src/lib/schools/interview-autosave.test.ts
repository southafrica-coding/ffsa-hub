import { describe, expect, it } from "vitest";
import {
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
} from "./interview-autosave";
import type { InterviewDraft } from "./interview-review-form";

function memoryStorage(): DraftStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

function draft(partial: Partial<InterviewDraft> = {}): InterviewDraft {
  return {
    applicationId: "app-1",
    notes: "",
    outcome: "pending",
    baselineNotes: "",
    baselineOutcome: "pending",
    ...partial,
  };
}

describe("interview draft storage", () => {
  it("keys by reviewer and application", () => {
    expect(interviewDraftKey("u1", "a1")).not.toBe(interviewDraftKey("u2", "a1"));
    expect(interviewDraftKey("u1", "a1")).not.toBe(interviewDraftKey("u1", "a2"));
  });

  it("round-trips a draft and clears it", () => {
    const storage = memoryStorage();
    const key = interviewDraftKey("u1", "a1");
    expect(writeLocalDraft(storage, key, { notes: "Loves the Word", outcome: "recommend" }, 123)).toBe(true);
    expect(readLocalDraft(storage, key)).toEqual({ notes: "Loves the Word", outcome: "recommend", savedAt: 123 });
    clearLocalDraft(storage, key);
    expect(readLocalDraft(storage, key)).toBeNull();
  });

  it("ignores junk and unknown outcomes", () => {
    const storage = memoryStorage();
    storage.setItem("k", "{not json");
    expect(readLocalDraft(storage, "k")).toBeNull();
    storage.setItem("k", JSON.stringify({ notes: 4 }));
    expect(readLocalDraft(storage, "k")).toBeNull();
    storage.setItem("k", JSON.stringify({ notes: "x", outcome: "maybe" }));
    expect(readLocalDraft(storage, "k")).toEqual({ notes: "x", outcome: "pending", savedAt: 0 });
  });

  it("reports a browser that refuses to store (private mode / quota)", () => {
    const refusing: DraftStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    expect(writeLocalDraft(refusing, "k", { notes: "x", outcome: "pending" }, 1)).toBe(false);
    expect(writeLocalDraft(null, "k", { notes: "x", outcome: "pending" }, 1)).toBe(false);
  });
});

describe("restore decision", () => {
  it("restores a device copy that differs from the server", () => {
    expect(
      shouldRestoreLocalDraft({ notes: "typed", outcome: "pending", savedAt: 1 }, { notes: "", outcome: "pending" })
    ).toBe(true);
  });
  it("drops a copy that matches the server (ignoring trailing spaces)", () => {
    expect(
      shouldRestoreLocalDraft({ notes: "same ", outcome: "hold", savedAt: 1 }, { notes: "same", outcome: "hold" })
    ).toBe(false);
  });
  it("never restores an empty copy over a saved note", () => {
    expect(
      shouldRestoreLocalDraft({ notes: " ", outcome: "pending", savedAt: 1 }, { notes: "saved", outcome: "recommend" })
    ).toBe(false);
  });
});

describe("autosave rules", () => {
  it("only sends when something changed", () => {
    expect(canAutosaveInterview(draft())).toBe(false);
    expect(canAutosaveInterview(draft({ notes: "a" }))).toBe(true);
    expect(hasUnsavedInterview(draft({ notes: "a ", baselineNotes: "a" }))).toBe(false);
  });

  it("never clears a stored note or outcome on a timer", () => {
    expect(canAutosaveInterview(draft({ notes: "", baselineNotes: "kept" }))).toBe(false);
    expect(canAutosaveInterview(draft({ outcome: "pending", baselineOutcome: "recommend", notes: "x" }))).toBe(false);
  });

  it("does not send notes over the server limit", () => {
    expect(canAutosaveInterview(draft({ notes: "x".repeat(NOTES_MAX + 1) }))).toBe(false);
  });

  it("builds the PUT body the reviews route expects", () => {
    expect(interviewSaveRequest("app-1", draft({ notes: "  hi  ", outcome: "hold" }))).toEqual({
      response_id: "app-1",
      notes: "hi",
      interview_outcome: "hold",
      clear_outcome: false,
      clear_notes: false,
    });
  });
});

describe("after a save", () => {
  it("adopts the stored row when nothing was typed meanwhile, keeping a trailing space", () => {
    const current = draft({ notes: "She is ready " });
    const next = draftAfterSave(current, { notes: "She is ready ", outcome: "pending" }, { notes: "She is ready", outcome: "pending" });
    expect(next.notes).toBe("She is ready ");
    expect(next.baselineNotes).toBe("She is ready");
    expect(hasUnsavedInterview(next)).toBe(false);
  });

  it("keeps text typed while the save was in flight", () => {
    const current = draft({ notes: "She is ready. Also" });
    const next = draftAfterSave(current, { notes: "She is ready.", outcome: "pending" }, { notes: "She is ready.", outcome: "pending" });
    expect(next.notes).toBe("She is ready. Also");
    expect(next.baselineNotes).toBe("She is ready.");
    expect(hasUnsavedInterview(next)).toBe(true);
  });
});

describe("status copy", () => {
  it("maps failures", () => {
    expect(statusForFailedSave(null)).toBe("offline");
    expect(statusForFailedSave(401)).toBe("expired");
    expect(statusForFailedSave(500)).toBe("failed");
  });
  it("says the text is kept when a save fails", () => {
    expect(interviewStatusText("expired")).toMatch(/sign-in has expired.*kept on this device/i);
    expect(interviewStatusText("failed", { error: "Notes are too long" })).toBe(
      "Notes are too long. Your notes are kept on this device."
    );
    expect(interviewStatusText("offline")).toMatch(/No connection/);
    expect(interviewStatusText("unsaved", { localOk: false })).toMatch(/tap Save/);
  });
});
