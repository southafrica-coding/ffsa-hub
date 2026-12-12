/** @vitest-environment happy-dom */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInterviewAutosave, type InterviewAutosave } from "./use-interview-autosave";
import {
  AUTOSAVE_INTERVAL_MS,
  DRAFT_TTL_MS,
  interviewDraftKey,
  sameInstant,
  type DraftStorage,
} from "@/lib/schools/interview-autosave";
import { draftFromSaved, preserveInterviewWrite, type InterviewDraft } from "@/lib/schools/interview-review-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = interviewDraftKey("u1", "app-1");
type Outcome = "pending" | "recommend" | "hold" | "decline";
type Saved = { notes: string; outcome: Outcome };

function memoryStorage(): DraftStorage & { map: Map<string, string> } {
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

/** The real route's merge rule and stale-write guard, over one in-memory row. */
function fakeServer(initial: { notes: string | null; interview_outcome: Outcome; updated_at: string } | null) {
  let row = initial ? { ...initial } : null;
  let version = 0;
  const puts: Array<Record<string, unknown>> = [];
  const fetchImpl = (async (_u: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    puts.push(body);
    if (body.expected_updated_at !== undefined) {
      const same = sameInstant(body.expected_updated_at, row?.updated_at ?? null);
      if (!same) {
        return new Response(JSON.stringify({ error: "changed", code: "stale_review", current: row }), { status: 409 });
      }
    }
    const w = preserveInterviewWrite({
      existing: row,
      notes: body.notes,
      outcome: body.interview_outcome,
      clearOutcome: body.clear_outcome === true,
      clearNotes: body.clear_notes === true,
    });
    version += 1;
    row = { notes: w.notes, interview_outcome: w.outcome, updated_at: `2026-12-08T10:00:0${version}.000+00:00` };
    return new Response(JSON.stringify({ review: { ...row } }), { status: 200 });
  }) as unknown as typeof fetch;
  return {
    puts,
    fetchImpl,
    get row() {
      return row;
    },
    /** Someone else (another device) writes. */
    external(notes: string, outcome: Outcome = "pending") {
      version += 10;
      row = { notes, interview_outcome: outcome, updated_at: `2026-12-08T11:00:${String(version).padStart(2, "0")}.000+00:00` };
    },
  };
}

type Handle = {
  autosave: InterviewAutosave;
  draft: InterviewDraft;
  setNotes: (v: string) => void;
  setOutcome: (o: Outcome) => void;
};
const handles: Record<string, Handle> = {};

function Harness({
  id = "p",
  storage,
  fetchImpl,
  saved = { notes: "", outcome: "pending" },
  updatedAt = null,
}: {
  id?: string;
  storage: DraftStorage;
  fetchImpl: typeof fetch;
  saved?: Saved;
  updatedAt?: string | null;
}) {
  const [draft, setDraft] = useState<InterviewDraft>(() => draftFromSaved(saved, "app-1"));
  const autosave = useInterviewAutosave({
    userId: "u1",
    applicationId: "app-1",
    ready: true,
    draft,
    serverUpdatedAt: updatedAt,
    storage,
    fetchImpl,
    onRestore: (form) => setDraft((d) => ({ ...d, ...form })),
    onSaved: (next) => setDraft(next),
  });
  handles[id] = {
    autosave,
    draft,
    setNotes: (v) => setDraft((d) => ({ ...d, notes: v })),
    setOutcome: (o) => setDraft((d) => ({ ...d, outcome: o })),
  };
  return null;
}

const roots: Root[] = [];
async function mount(props: Parameters<typeof Harness>[0]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const r = createRoot(host);
  roots.push(r);
  await act(async () => r.render(<Harness {...props} />));
  return r;
}
const tick = async (ms: number) => {
  await act(async () => vi.advanceTimersByTime(ms));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const p = () => handles.p;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-08T09:00:00Z"));
});
afterEach(async () => {
  for (const r of roots) await act(async () => r.unmount());
  roots.length = 0;
  for (const k of Object.keys(handles)) delete handles[k];
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const T0 = "2026-12-07T14:29:48.339+00:00";
const baselineFor = (notes: string, outcome: Outcome, updatedAt: string | null) => ({ notes, outcome, updatedAt });

describe("device copy", () => {
  it("is kept on the device a moment after typing, stamped with the Hub row it started from", async () => {
    const storage = memoryStorage();
    await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch, saved: { notes: "hub", outcome: "hold" }, updatedAt: T0 });
    await act(async () => p().setNotes("hub plus more"));
    expect(p().autosave.status).toBe("unsaved");
    await tick(700);
    const stored = JSON.parse(storage.map.get(KEY)!);
    expect(stored.notes).toBe("hub plus more");
    expect(stored.baseline).toEqual(baselineFor("hub", "hold", T0));
  });

  it("restores silently, with the notice, when the Hub still matches the copy's baseline (crash, reload)", async () => {
    const storage = memoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ notes: "Lost before", outcome: "hold", savedAt: Date.now() - 60_000, baseline: baselineFor("", "pending", null) })
    );
    await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(p().draft.notes).toBe("Lost before");
    expect(p().draft.outcome).toBe("hold");
    expect(p().autosave.restoredAt).not.toBeNull();
    expect(p().autosave.conflict).toBeNull();
  });

  it("writes the copy straight away when the screen goes away", async () => {
    const storage = memoryStorage();
    const r = await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch });
    await act(async () => p().setNotes("Typed just before the crash"));
    await act(async () => r.unmount());
    roots.length = 0;
    expect(JSON.parse(storage.map.get(KEY)!).notes).toBe("Typed just before the crash");
  });

  it("drops a copy past the TTL instead of restoring it", async () => {
    const storage = memoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ notes: "ancient", outcome: "pending", savedAt: Date.now() - DRAFT_TTL_MS - 1000, baseline: baselineFor("", "pending", null) })
    );
    await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(p().draft.notes).toBe("");
    expect(p().autosave.restoredAt).toBeNull();
    expect(storage.map.has(KEY)).toBe(false);
  });

  it("purges other accounts' day-old copies on mount", async () => {
    const storage = memoryStorage();
    const other = interviewDraftKey("someone-else", "app-9");
    storage.setItem(other, JSON.stringify({ notes: "theirs", outcome: "pending", savedAt: Date.now() - 2 * 86400_000 }));
    await mount({ storage, fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(storage.map.has(other)).toBe(false);
  });
});

describe("server saves", () => {
  it("saves on the timer, names the row version, and clears the device copy once confirmed", async () => {
    const storage = memoryStorage();
    const srv = fakeServer(null);
    await mount({ storage, fetchImpl: srv.fetchImpl });
    await act(async () => p().setNotes("Ready to go"));
    await tick(AUTOSAVE_INTERVAL_MS + 10);
    expect(srv.puts).toHaveLength(1);
    expect(srv.puts[0]).toMatchObject({ response_id: "app-1", notes: "Ready to go", clear_notes: false, expected_updated_at: null });
    expect(p().autosave.status).toBe("saved");
    expect(storage.map.has(KEY)).toBe(false);
    // The next save carries the version the server just returned.
    const firstStamp = srv.row!.updated_at;
    await act(async () => p().setNotes("Ready to go, and more"));
    await act(async () => p().autosave.flush());
    await tick(10);
    expect(srv.puts[1].expected_updated_at).toBe(firstStamp);
    expect(srv.row!.notes).toBe("Ready to go, and more");
  });

  it("S5: text typed while a save is in flight is kept and sent next", async () => {
    const storage = memoryStorage();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const srv = fakeServer(null);
    const slow = (async (u: string, i: RequestInit) => {
      await gate;
      return srv.fetchImpl(u, i);
    }) as unknown as typeof fetch;
    await mount({ storage, fetchImpl: slow });
    await act(async () => p().setNotes("abc"));
    await act(async () => p().autosave.flush());
    await act(async () => p().setNotes("abcdef"));
    await act(async () => p().autosave.flush());
    await act(async () => {
      release();
      await Promise.resolve();
      await Promise.resolve();
    });
    await tick(10);
    expect(p().draft.notes).toBe("abcdef");
    expect(srv.row!.notes).toBe("abc");
    expect(p().autosave.unsaved).toBe(true);
    await tick(AUTOSAVE_INTERVAL_MS + 10);
    expect(srv.row!.notes).toBe("abcdef");
  });

  it("a failed save keeps the device copy and says so; a 401 asks to sign in again; offline retries", async () => {
    const storage = memoryStorage();
    let mode: "500" | "401" | "net" | "html" = "500";
    const fetchImpl = (async () => {
      if (mode === "net") throw new TypeError("Failed to fetch");
      if (mode === "html") return new Response("<html>login</html>", { status: 200 });
      if (mode === "401") return new Response(JSON.stringify({ error: "Not authenticated" }), { status: 401 });
      return new Response(JSON.stringify({ error: "Database is busy" }), { status: 500 });
    }) as unknown as typeof fetch;
    await mount({ storage, fetchImpl });
    await act(async () => p().setNotes("Must not vanish"));
    await act(async () => p().autosave.flush());
    await tick(1);
    expect(p().autosave.statusText).toMatch(/Database is busy.*kept on this device/);
    mode = "401";
    await act(async () => void (await p().autosave.saveNow()));
    expect(p().autosave.status).toBe("expired");
    mode = "net";
    await act(async () => void (await p().autosave.saveNow()));
    expect(p().autosave.status).toBe("offline");
    mode = "html";
    await act(async () => void (await p().autosave.saveNow()));
    expect(p().autosave.status).toBe("failed");
    expect(p().draft.notes).toBe("Must not vanish");
    expect(JSON.parse(storage.map.get(KEY)!).notes).toBe("Must not vanish");
  });

  it("S4: whitespace or an emptied box never goes over a saved note on a timer", async () => {
    const srv = fakeServer({ notes: "Saved", interview_outcome: "pending", updated_at: T0 });
    await mount({ storage: memoryStorage(), fetchImpl: srv.fetchImpl, saved: { notes: "Saved", outcome: "pending" }, updatedAt: T0 });
    await act(async () => p().setNotes("   \n "));
    await act(async () => p().autosave.flush());
    await tick(AUTOSAVE_INTERVAL_MS * 2);
    expect(srv.puts).toHaveLength(0);
    expect(p().autosave.status).toBe("needs_save");
    expect(p().autosave.statusText).toMatch(/tap Save/i);
  });
});

describe("N1: notes under 'No decision yet'", () => {
  it("S3b: pick 'No decision yet' then type the interview: the notes really save, the Hub keeps its outcome, the status says what is left", async () => {
    const srv = fakeServer({ notes: "old", interview_outcome: "recommend", updated_at: T0 });
    await mount({ storage: memoryStorage(), fetchImpl: srv.fetchImpl, saved: { notes: "old", outcome: "recommend" }, updatedAt: T0 });
    await act(async () => p().setOutcome("pending"));
    await act(async () => p().setNotes("old plus a lot more typed"));
    await act(async () => p().autosave.flush());
    await tick(AUTOSAVE_INTERVAL_MS + 10);
    expect(srv.puts).toHaveLength(1);
    expect(srv.puts[0]).toMatchObject({ clear_outcome: false, interview_outcome: "recommend" });
    expect(srv.row!.notes).toBe("old plus a lot more typed");
    expect(srv.row!.interview_outcome).toBe("recommend");
    // The reviewer's choice stays on screen and is honestly reported as not saved.
    expect(p().draft.outcome).toBe("pending");
    expect(p().autosave.status).toBe("needs_save");
    expect(p().autosave.statusText).toMatch(/tap Save to confirm “No decision yet”/);
    // The Save button then sends the clear.
    await act(async () => void (await p().autosave.saveNow()));
    expect(srv.row!.interview_outcome).toBe("pending");
    expect(p().autosave.status).toBe("saved");
  });
});

describe("B1: stale writes", () => {
  it("S1: an old phone draft never overwrites newer Hub notes: no silent restore, no autosave, the reviewer chooses", async () => {
    const storage = memoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ notes: "OLD phone draft", outcome: "pending", savedAt: Date.now() - 5 * 86400_000, baseline: baselineFor("", "pending", null) })
    );
    const srv = fakeServer({ notes: "NEWER laptop notes, saved yesterday", interview_outcome: "pending", updated_at: T0 });
    await mount({ storage, fetchImpl: srv.fetchImpl, saved: { notes: srv.row!.notes!, outcome: "pending" }, updatedAt: T0 });
    expect(p().draft.notes).toBe("NEWER laptop notes, saved yesterday");
    expect(p().autosave.restoredAt).toBeNull();
    expect(p().autosave.status).toBe("conflict");
    expect(p().autosave.conflict?.device.notes).toBe("OLD phone draft");
    await tick(AUTOSAVE_INTERVAL_MS * 3);
    await act(async () => p().autosave.flush());
    expect(srv.puts).toHaveLength(0);
    expect(srv.row!.notes).toBe("NEWER laptop notes, saved yesterday");
    // The device copy is still there, untouched, until the reviewer chooses.
    expect(JSON.parse(storage.map.get(KEY)!).notes).toBe("OLD phone draft");
  });

  it("S1 → keep Hub: the device copy is dropped and nothing is sent", async () => {
    const storage = memoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ notes: "OLD phone draft", outcome: "pending", savedAt: Date.now() - 86400_000, baseline: baselineFor("", "pending", null) })
    );
    const srv = fakeServer({ notes: "NEWER", interview_outcome: "pending", updated_at: T0 });
    await mount({ storage, fetchImpl: srv.fetchImpl, saved: { notes: "NEWER", outcome: "pending" }, updatedAt: T0 });
    await act(async () => p().autosave.chooseConflict("hub"));
    expect(p().autosave.status).not.toBe("conflict");
    expect(p().draft.notes).toBe("NEWER");
    expect(storage.map.has(KEY)).toBe(false);
    await tick(AUTOSAVE_INTERVAL_MS * 2);
    expect(srv.puts).toHaveLength(0);
  });

  it("S1 → use device copy: it goes over the Hub copy on purpose, checked against the Hub row", async () => {
    const storage = memoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ notes: "OLD phone draft", outcome: "pending", savedAt: Date.now() - 86400_000, baseline: baselineFor("", "pending", null) })
    );
    const srv = fakeServer({ notes: "NEWER", interview_outcome: "pending", updated_at: T0 });
    await mount({ storage, fetchImpl: srv.fetchImpl, saved: { notes: "NEWER", outcome: "pending" }, updatedAt: T0 });
    await act(async () => p().autosave.chooseConflict("device"));
    expect(p().draft.notes).toBe("OLD phone draft");
    await tick(AUTOSAVE_INTERVAL_MS + 10);
    expect(srv.puts).toHaveLength(1);
    expect(srv.puts[0].expected_updated_at).toBe(T0);
    expect(srv.row!.notes).toBe("OLD phone draft");
  });

  it("S1 → keep both: Hub text, then the device text under a divider", async () => {
    const storage = memoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ notes: "from phone", outcome: "pending", savedAt: Date.now() - 86400_000, baseline: baselineFor("", "pending", null) })
    );
    const srv = fakeServer({ notes: "from laptop", interview_outcome: "pending", updated_at: T0 });
    await mount({ storage, fetchImpl: srv.fetchImpl, saved: { notes: "from laptop", outcome: "pending" }, updatedAt: T0 });
    await act(async () => p().autosave.chooseConflict("both"));
    await tick(AUTOSAVE_INTERVAL_MS + 10);
    expect(srv.row!.notes).toMatch(/^from laptop\n\n— typed on this device —\nfrom phone$/);
  });

  it("S2: two tabs for one reviewer: the second tab's autosave is refused with the first tab's notes kept, and it gets the chooser", async () => {
    const srv = fakeServer({ notes: "X", interview_outcome: "pending", updated_at: T0 });
    const common = { fetchImpl: srv.fetchImpl, saved: { notes: "X", outcome: "pending" as Outcome }, updatedAt: T0 };
    await mount({ id: "A", storage: memoryStorage(), ...common });
    await mount({ id: "B", storage: memoryStorage(), ...common });
    await act(async () => handles.A.setNotes("X + typed in tab A"));
    await act(async () => handles.A.autosave.flush());
    await tick(10);
    expect(srv.row!.notes).toBe("X + typed in tab A");
    await act(async () => handles.B.setNotes("X + typed in tab B"));
    await act(async () => handles.B.autosave.flush());
    await tick(10);
    expect(srv.row!.notes).toBe("X + typed in tab A");
    expect(handles.B.autosave.status).toBe("conflict");
    expect(handles.B.autosave.conflict?.hub.notes).toBe("X + typed in tab A");
    expect(handles.B.autosave.conflict?.device.notes).toBe("X + typed in tab B");
    // B's text is still on screen and on the device.
    expect(handles.B.draft.notes).toBe("X + typed in tab B");
    // No more attempts while the chooser is open.
    const before = srv.puts.length;
    await tick(AUTOSAVE_INTERVAL_MS * 2);
    expect(srv.puts.length).toBe(before);
  });

  it("another device saved while this one was open: a manual Save also gets the chooser instead of overwriting", async () => {
    const srv = fakeServer({ notes: "X", interview_outcome: "pending", updated_at: T0 });
    await mount({ storage: memoryStorage(), fetchImpl: srv.fetchImpl, saved: { notes: "X", outcome: "pending" }, updatedAt: T0 });
    srv.external("X + laptop");
    await act(async () => p().setNotes("X + phone"));
    await act(async () => void (await p().autosave.saveNow()));
    expect(p().autosave.status).toBe("conflict");
    expect(srv.row!.notes).toBe("X + laptop");
    await act(async () => p().autosave.chooseConflict("device"));
    await act(async () => void (await p().autosave.saveNow()));
    expect(srv.row!.notes).toBe("X + phone");
  });
});
