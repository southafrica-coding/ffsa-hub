import { describe, expect, it, vi } from "vitest";
import {
  NOTES_MAX,
  APPEND_DIVIDER,
  DRAFT_KEY_PREFIX,
  DRAFT_TTL_MS,
  OTHER_USER_GRACE_MS,
  canAutosaveInterview,
  clearLocalDraft,
  countUnsyncedDrafts,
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
  sameInstant,
  statusForFailedSave,
  sweepLocalDrafts,
  writeLocalDraft,
  type DraftStorage,
  type LocalInterviewDraft,
} from "./interview-autosave";
import { confirmSignOutWithDrafts } from "./interview-signout-guard";
import type { InterviewDraft } from "./interview-review-form";

function memoryStorage(): Required<DraftStorage> & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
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

const NOW = Date.UTC(2026, 11, 8, 9, 0, 0);
const T1 = "2026-12-07T14:29:48.339438+00:00";
const T2 = "2026-12-08T07:00:00.000+00:00";

function local(partial: Partial<LocalInterviewDraft> = {}): LocalInterviewDraft {
  return {
    notes: "typed",
    outcome: "pending",
    savedAt: NOW - 60_000,
    baseline: { notes: "", outcome: "pending", updatedAt: null },
    ...partial,
  };
}

describe("restore decision", () => {
  it("restores silently when the Hub is exactly what the copy was written against", () => {
    expect(
      decideRestore(local({ baseline: { notes: "hub", outcome: "hold", updatedAt: T1 } }), { notes: "hub", outcome: "hold", updatedAt: T1 }, NOW)
    ).toEqual({ kind: "restore" });
  });
  it("treats the same instant in another timestamp format as the same row", () => {
    expect(sameInstant("2026-12-07T14:29:48.339Z", "2026-12-07T14:29:48.339000+00:00")).toBe(true);
    expect(sameInstant(null, null)).toBe(true);
    expect(sameInstant(null, T1)).toBe(false);
  });
  it("S1: a stale copy against newer Hub notes is a conflict, never a silent restore", () => {
    expect(
      decideRestore(
        local({ notes: "OLD phone draft", baseline: { notes: "", outcome: "pending", updatedAt: null } }),
        { notes: "NEWER laptop notes", outcome: "pending", updatedAt: T2 },
        NOW
      )
    ).toEqual({ kind: "conflict" });
  });
  it("a copy with no baseline cannot prove it is current: conflict", () => {
    expect(
      decideRestore({ notes: "typed", outcome: "pending", savedAt: NOW - 1000 }, { notes: "hub", outcome: "pending", updatedAt: T1 }, NOW)
    ).toEqual({ kind: "conflict" });
  });
  it("drops a copy that matches the Hub (ignoring trailing spaces)", () => {
    expect(decideRestore(local({ notes: "same " }), { notes: "same", outcome: "pending", updatedAt: T1 }, NOW)).toEqual({ kind: "none" });
  });
  it("never restores an empty copy over a saved note", () => {
    expect(decideRestore(local({ notes: " " }), { notes: "saved", outcome: "recommend", updatedAt: T1 }, NOW)).toEqual({ kind: "none" });
  });
  it("ignores a copy past the TTL even if the Hub still matches", () => {
    const old = local({ savedAt: NOW - DRAFT_TTL_MS - 1000 });
    expect(decideRestore(old, { notes: "", outcome: "pending", updatedAt: null }, NOW)).toEqual({ kind: "none" });
  });
  it("the baseline round-trips through storage", () => {
    const storage = memoryStorage();
    const key = interviewDraftKey("u1", "a1");
    writeLocalDraft(storage, key, { notes: "n", outcome: "hold" }, 5, { notes: "b", outcome: "recommend", updatedAt: T1 });
    expect(readLocalDraft(storage, key)?.baseline).toEqual({ notes: "b", outcome: "recommend", updatedAt: T1 });
  });
});

describe("housekeeping", () => {
  function seed(storage: ReturnType<typeof memoryStorage>, user: string, app: string, savedAt: number, notes = "x") {
    storage.setItem(interviewDraftKey(user, app), JSON.stringify({ notes, outcome: "pending", savedAt }));
  }
  it("purges by age, unreadable copies and other accounts' day-old copies, and keeps the rest", () => {
    const storage = memoryStorage();
    seed(storage, "me", "fresh", NOW - 1000);
    seed(storage, "me", "ancient", NOW - DRAFT_TTL_MS - 1000);
    seed(storage, "other", "recent", NOW - 1000);
    seed(storage, "other", "stale", NOW - OTHER_USER_GRACE_MS - 1000);
    storage.setItem(`${DRAFT_KEY_PREFIX}me:junk`, "{nope");
    storage.setItem("unrelated", "keep");
    const removed = sweepLocalDrafts(storage, "me", NOW);
    expect(removed.sort()).toEqual(
      [interviewDraftKey("me", "ancient"), interviewDraftKey("other", "stale"), `${DRAFT_KEY_PREFIX}me:junk`].sort()
    );
    expect(storage.map.has(interviewDraftKey("me", "fresh"))).toBe(true);
    expect(storage.map.has(interviewDraftKey("other", "recent"))).toBe(true);
    expect(storage.map.get("unrelated")).toBe("keep");
  });
  it("counts unsynced copies for the sign-out warning and never deletes them", () => {
    const storage = memoryStorage();
    seed(storage, "me", "a", NOW - 1000, "typed");
    seed(storage, "me", "b", NOW - 1000, "  ");
    expect(countUnsyncedDrafts(storage, NOW)).toBe(1);
    expect(confirmSignOutWithDrafts(storage, () => false, NOW)).toBe(false);
    expect(confirmSignOutWithDrafts(storage, () => true, NOW)).toBe(true);
    expect(storage.map.size).toBe(2);
    const empty = memoryStorage();
    const ask = vi.fn(() => false);
    expect(confirmSignOutWithDrafts(empty, ask, NOW)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("autosave rules", () => {
  it("only sends when something changed", () => {
    expect(canAutosaveInterview(draft())).toBe(false);
    expect(canAutosaveInterview(draft({ notes: "a" }))).toBe(true);
    expect(hasUnsavedInterview(draft({ notes: "a ", baselineNotes: "a" }))).toBe(false);
  });

  it("never clears a stored note on a timer", () => {
    expect(planAutosave("app-1", draft({ notes: "", baselineNotes: "kept" }))).toBeNull();
    expect(needsSaveButton(draft({ notes: "", baselineNotes: "kept" }))).toBe(true);
  });

  it("N1: notes typed under 'No decision yet' are sent with the stored outcome kept", () => {
    const d = draft({ outcome: "pending", baselineOutcome: "recommend", notes: "all the new interview notes", baselineNotes: "old" });
    const plan = planAutosave("app-1", d);
    expect(plan).not.toBeNull();
    expect(plan!.body).toMatchObject({
      notes: "all the new interview notes",
      interview_outcome: "recommend",
      clear_outcome: false,
      clear_notes: false,
    });
    expect(plan!.sent.outcome).toBe("recommend");
  });

  it("N1: an outcome-only clear waits for the Save button, and the status says so", () => {
    const d = draft({ outcome: "pending", baselineOutcome: "recommend", notes: "same", baselineNotes: "same" });
    expect(planAutosave("app-1", d)).toBeNull();
    expect(needsSaveButton(d)).toBe(true);
    expect(interviewStatusText("needs_save", { waitingOn: "outcome" })).toMatch(/tap Save to confirm “No decision yet”/);
    expect(interviewStatusText("needs_save", { waitingOn: "outcome" })).not.toMatch(/saving soon/i);
  });

  it("does not send notes over the server limit", () => {
    expect(canAutosaveInterview(draft({ notes: "x".repeat(NOTES_MAX + 1) }))).toBe(false);
  });

  it("builds the PUT body the reviews route expects, naming the row version", () => {
    expect(interviewSaveRequest("app-1", draft({ notes: "  hi  ", outcome: "hold" }), T1)).toEqual({
      response_id: "app-1",
      notes: "hi",
      interview_outcome: "hold",
      clear_outcome: false,
      clear_notes: false,
      expected_updated_at: T1,
    });
    expect(interviewSaveRequest("app-1", draft({ notes: "x" }), null).expected_updated_at).toBeNull();
  });
});

describe("conflict choice", () => {
  const conflict = {
    device: { notes: "device text", outcome: "pending" as const },
    deviceSavedAt: 1,
    hub: { notes: "hub text", outcome: "recommend" as const, updatedAt: T2 },
  };
  it("keep Hub: the Hub copy, nothing unsaved", () => {
    const d = draftAfterConflictChoice("app-1", conflict, "hub");
    expect(d).toMatchObject({ notes: "hub text", outcome: "recommend", baselineNotes: "hub text" });
    expect(hasUnsavedInterview(d)).toBe(false);
  });
  it("use device: device text over the Hub copy, based on the Hub row so the next save is checked against it", () => {
    const d = draftAfterConflictChoice("app-1", conflict, "device");
    expect(d.notes).toBe("device text");
    expect(d.baselineNotes).toBe("hub text");
    expect(hasUnsavedInterview(d)).toBe(true);
  });
  it("keep both: Hub text then device text, Hub outcome; no duplicate when already contained", () => {
    const d = draftAfterConflictChoice("app-1", conflict, "both");
    expect(d.notes).toBe(`hub text${APPEND_DIVIDER}device text`);
    expect(d.outcome).toBe("recommend");
    expect(draftAfterConflictChoice("app-1", { ...conflict, device: { notes: "text", outcome: "pending" } }, "both").notes).toBe("hub text");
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
