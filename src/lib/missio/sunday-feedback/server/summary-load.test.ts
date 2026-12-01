import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { DEFAULT_PCO_SUNDAYS_CONFIG } from "@/lib/missio/serve-join/pco-services";
import { runSundayFeedbackSend } from "./run";
import { loadSundayFeedbackSummary } from "./summary-load";
import { memoryStore } from "./testing/memory-store";
import { PCO_ENV, pcoFake } from "./testing/pco-fake";
import { senderFake } from "./testing/sender-fake";

const ON = { feedbackEnabled: true, pcoSundaysEnabled: true };
const WED = new Date("2026-12-02T06:00:00Z");

afterEach(() => vi.restoreAllMocks());

async function seeded() {
  const store = memoryStore();
  await runSundayFeedbackSend({
    store,
    sender: senderFake().sender,
    loadConfig: async () => DEFAULT_PCO_SUNDAYS_CONFIG,
    pco: pcoFake().deps,
    env: PCO_ENV,
    now: () => new Date("2026-11-30T06:00:00Z"),
    flags: ON,
  });
  // Pieter (Setup/Teardown) replies.
  const invite = store.invites.find((i) => i.pco_person_id === "1002")!;
  Object.assign(invite, { status: "submitted", submitted_at: "2026-11-30T09:00:00.000Z" });
  await store.insertFeedback({
    invite,
    rating: 4,
    wentWell: "Load-in was quick",
    improve: "More hands at teardown",
    issues: null,
    celebrateFollowup: null,
    teamAnswers: {},
    submittedAt: "2026-11-30T09:00:00.000Z",
  });
  store.calls.length = 0;
  return store;
}

describe("loadSundayFeedbackSummary", () => {
  it("lists every team's notes and everyone still missing, with names read live", async () => {
    const store = await seeded();
    const pco = pcoFake();
    const out = await loadSundayFeedbackSummary({ store, loadConfig: async () => DEFAULT_PCO_SUNDAYS_CONFIG, pco: pco.deps, env: PCO_ENV, now: () => WED, flags: ON });
    expect(out.status).toBe("ok");
    if (out.status !== "ok") return;
    const s = out.summary;
    expect(s).toMatchObject({ serviceDate: "2026-11-29", serviceDateLabel: "Sunday 29 November", namesPartial: false, counts: { teams: 9, invited: 10, submitted: 1, missing: 9 } });
    const setup = s.teams.find((t) => t.pcoTeamId === "2")!;
    expect(setup.name).toBe("Setup/Teardown Team");
    expect(setup.notes).toEqual([expect.objectContaining({ name: "Pieter Botha", rating: 4, wentWell: "Load-in was quick" })]);
    expect(setup.missing).toEqual([]);
    const host = s.teams.find((t) => t.pcoTeamId === "9")!;
    expect(host.missing.map((m) => m.name).sort()).toEqual(["Ruth Adams", "Thandi Mokoena"]);
    // No phone ever reaches the summary.
    expect(JSON.stringify(s)).not.toMatch(/\+27|082 /);
    expect(pco.requests.every((r) => r.method === "GET")).toBe(true);
  });

  it("still loads with namesPartial when Planning Center can't be read", async () => {
    const store = await seeded();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await loadSundayFeedbackSummary({ store, loadConfig: async () => DEFAULT_PCO_SUNDAYS_CONFIG, pco: pcoFake({ failAll: true }).deps, env: PCO_ENV, now: () => WED, flags: ON });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.summary.namesPartial).toBe(true);
    expect(out.summary.counts.missing).toBe(9);
    expect(out.summary.teams.flatMap((t) => t.missing).every((m) => m.name === null)).toBe(true);
  });

  it("off → no reads; a non-Sunday date is refused before any read", async () => {
    const store = memoryStore();
    expect(await loadSundayFeedbackSummary({ store, loadConfig: vi.fn() })).toEqual({ status: "off" });
    expect(await loadSundayFeedbackSummary({ store, loadConfig: vi.fn(), flags: ON }, { serviceDate: "2026-11-30" })).toEqual({ status: "invalid_date" });
    expect(store.calls).toEqual([]);
  });
});
