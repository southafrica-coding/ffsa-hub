/** @vitest-environment happy-dom */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInterviewAutosave, type InterviewAutosave } from "./use-interview-autosave";
import { AUTOSAVE_INTERVAL_MS, interviewDraftKey, type DraftStorage } from "@/lib/schools/interview-autosave";
import { draftFromSaved, type InterviewDraft } from "@/lib/schools/interview-review-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = interviewDraftKey("u1", "app-1");

function memoryStorage(): DraftStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

let latest: { autosave: InterviewAutosave; draft: InterviewDraft; setNotes: (v: string) => void } | null = null;

function Harness({
  storage,
  fetchImpl,
  saved = { notes: "", outcome: "pending" as const },
}: {
  storage: DraftStorage;
  fetchImpl: typeof fetch;
  saved?: { notes: string; outcome: "pending" | "recommend" | "hold" | "decline" };
}) {
  const [draft, setDraft] = useState<InterviewDraft>(() => draftFromSaved(saved, "app-1"));
  const autosave = useInterviewAutosave({
    userId: "u1",
    applicationId: "app-1",
    ready: true,
    draft,
    storage,
    fetchImpl,
    onRestore: (form) => setDraft((d) => ({ ...d, ...form })),
    onSaved: (next) => setDraft(next),
  });
  latest = { autosave, draft, setNotes: (v) => setDraft((d) => ({ ...d, notes: v })) };
  return null;
}

function ok(review: Record<string, unknown>) {
  return new Response(JSON.stringify({ review }), { status: 200, headers: { "content-type": "application/json" } });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mount(props: Parameters<typeof Harness>[0]) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness {...props} />));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  latest = null;
  vi.useRealTimers();
});

describe("useInterviewAutosave", () => {
  it("keeps typed notes on the device a moment after typing", async () => {
    const storage = memoryStorage();
    await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch });
    await act(async () => latest!.setNotes("Strong calling"));
    expect(latest!.autosave.status).toBe("unsaved");
    await act(async () => vi.advanceTimersByTime(700));
    expect(JSON.parse(storage.map.get(KEY)!).notes).toBe("Strong calling");
  });

  it("restores a device copy on reload and says so", async () => {
    const storage = memoryStorage();
    storage.setItem(KEY, JSON.stringify({ notes: "Lost before", outcome: "hold", savedAt: Date.now() }));
    await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(latest!.draft.notes).toBe("Lost before");
    expect(latest!.draft.outcome).toBe("hold");
    expect(latest!.autosave.restoredAt).not.toBeNull();
    expect(latest!.autosave.status).toBe("unsaved");
  });

  it("saves to the server on the timer and clears the device copy once confirmed", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      return ok({ notes: body.notes, interview_outcome: body.interview_outcome });
    });
    await mount({ storage, fetchImpl: fetchImpl as unknown as typeof fetch });
    await act(async () => latest!.setNotes("Ready to go"));
    await act(async () => vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS + 10));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1].body));
    expect(body).toMatchObject({ response_id: "app-1", notes: "Ready to go", clear_notes: false });
    expect(latest!.autosave.status).toBe("saved");
    expect(storage.map.has(KEY)).toBe(false);
  });

  it("on blur, a failed save keeps the device copy and says so", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "Database is busy" }), { status: 500 }));
    await mount({ storage, fetchImpl: fetchImpl as unknown as typeof fetch });
    await act(async () => latest!.setNotes("Must not vanish"));
    await act(async () => latest!.autosave.flush());
    await act(async () => {
      await Promise.resolve();
    });
    expect(latest!.autosave.status).toBe("failed");
    expect(latest!.autosave.statusText).toMatch(/Database is busy.*kept on this device/);
    expect(latest!.draft.notes).toBe("Must not vanish");
    expect(JSON.parse(storage.map.get(KEY)!).notes).toBe("Must not vanish");
  });

  it("an expired sign-in keeps the text and asks to sign in again", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "Not authenticated" }), { status: 401 }));
    await mount({ storage, fetchImpl: fetchImpl as unknown as typeof fetch });
    await act(async () => latest!.setNotes("Still here"));
    await act(async () => {
      await latest!.autosave.saveNow();
    });
    expect(latest!.autosave.status).toBe("expired");
    expect(latest!.autosave.statusText).toMatch(/sign-in has expired/);
    expect(latest!.draft.notes).toBe("Still here");
    expect(storage.map.has(KEY)).toBe(true);
  });

  it("a network failure reads as offline, and a 200 that is not a saved row is not a save", async () => {
    const storage = memoryStorage();
    let call = 0;
    const fetchImpl = vi.fn(async () => {
      call += 1;
      if (call === 1) throw new TypeError("Failed to fetch");
      return new Response("<html>login</html>", { status: 200 });
    });
    await mount({ storage, fetchImpl: fetchImpl as unknown as typeof fetch });
    await act(async () => latest!.setNotes("Offline notes"));
    await act(async () => {
      await latest!.autosave.saveNow();
    });
    expect(latest!.autosave.status).toBe("offline");
    await act(async () => {
      await latest!.autosave.saveNow();
    });
    expect(latest!.autosave.status).toBe("failed");
    expect(storage.map.has(KEY)).toBe(true);
  });

  it("never clears a saved note on a timer", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn();
    await mount({
      storage,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saved: { notes: "Saved earlier", outcome: "recommend" },
    });
    await act(async () => latest!.setNotes(""));
    await act(async () => vi.advanceTimersByTime(AUTOSAVE_INTERVAL_MS * 2));
    await act(async () => latest!.autosave.flush());
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("writes the device copy straight away when the screen goes away", async () => {
    const storage = memoryStorage();
    await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch });
    await act(async () => latest!.setNotes("Typed just before the crash"));
    // No time passes: the debounce has not fired yet.
    await act(async () => root!.unmount());
    root = null;
    expect(JSON.parse(storage.map.get(KEY)!).notes).toBe("Typed just before the crash");
  });
});
