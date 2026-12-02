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
    const out = await loadSundayFeedbackSummary({ store, pco: pco.deps, env: PCO_ENV, now: () => WED, flags: ON });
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

  it("includes each team's rating and details (and an empty team_answers object when neither was answered)", async () => {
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
    const setup = store.invites.find((i) => i.pco_person_id === "1002")!;
    Object.assign(setup, { status: "submitted", submitted_at: "2026-11-30T09:00:00.000Z" });
    await store.insertFeedback({
      invite: setup,
      rating: 4,
      wentWell: "Load-in was quick",
      improve: "More hands at teardown",
      issues: null,
      celebrateFollowup: null,
      teamAnswers: { overall: 4, details: "The room was ready early." },
      submittedAt: "2026-11-30T09:00:00.000Z",
    });
    const worship = store.invites.find((i) => i.team_name && /worship/i.test(i.team_name))!;
    Object.assign(worship, { status: "submitted", submitted_at: "2026-11-30T10:00:00.000Z" });
    await store.insertFeedback({
      invite: worship,
      rating: 5,
      wentWell: "The room sang.",
      improve: "In-ears earlier.",
      issues: null,
      celebrateFollowup: null,
      teamAnswers: {},
      submittedAt: "2026-11-30T10:00:00.000Z",
    });
    const out = await loadSundayFeedbackSummary({ store, pco: pcoFake().deps, env: PCO_ENV, now: () => WED, flags: ON });
    expect(out.status).toBe("ok");
    if (out.status !== "ok") return;
    const setupNote = out.summary.teams.find((t) => t.pcoTeamId === setup.pco_team_id)?.notes[0];
    expect(setupNote?.teamAnswers).toEqual({ overall: 4, details: "The room was ready early." });
    const worshipNote = out.summary.teams.find((t) => t.pcoTeamId === worship.pco_team_id)?.notes[0];
    expect(worshipNote?.teamAnswers).toEqual({});
  });

  it("team names come from invites.team_name: PCO-only teams (Service Leaders, Host) keep their real names, even with PCO down", async () => {
    const store = await seeded();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const pco of [pcoFake(), pcoFake({ failAll: true })]) {
      const out = await loadSundayFeedbackSummary({ store, pco: pco.deps, env: PCO_ENV, now: () => WED, flags: ON });
      if (out.status !== "ok") throw new Error(out.status);
      const byId = new Map(out.summary.teams.map((t) => [t.pcoTeamId, t.name]));
      expect(byId.get("8")).toBe("Service Leaders");
      expect(byId.get("9")).toBe("Host");
      expect(byId.get("7")).toBe("Worship Team");
      expect(byId.get("1")).toBe("Audio/Visual");
      // No team directory or team-map read: only People.
      expect(pco.requests.every((r) => !r.url.includes("/teams"))).toBe(true);
    }
  });

  it("still loads with namesPartial when Planning Center can't be read", async () => {
    const store = await seeded();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await loadSundayFeedbackSummary({ store, pco: pcoFake({ failAll: true }).deps, env: PCO_ENV, now: () => WED, flags: ON });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.summary.namesPartial).toBe(true);
    expect(out.summary.counts.missing).toBe(9);
    expect(out.summary.teams.flatMap((t) => t.missing).every((m) => m.name === null)).toBe(true);
  });

  it("off → no reads; a non-Sunday date is refused before any read", async () => {
    const store = memoryStore();
    expect(await loadSundayFeedbackSummary({ store })).toEqual({ status: "off" });
    expect(await loadSundayFeedbackSummary({ store, flags: ON }, { serviceDate: "2026-11-30" })).toEqual({ status: "invalid_date" });
    expect(store.calls).toEqual([]);
  });
});

describe("loadSundayFeedbackSummary with the open link", () => {
  const OPEN_ONLY = { openLinkEnabled: true };
  const open = (over: Record<string, unknown> = {}) => ({
    id: "open-1",
    org_id: "org-missio",
    service_date: "2026-11-29",
    team_kind: "welcoming" as const,
    submitter_name: "Thandi Nkosi",
    rating: 5 as number | null,
    team_answers: { details: "A lovely morning" } as Record<string, unknown> | null,
    submitted_at: "2026-11-30T10:00:00.000Z",
    ...over,
  });

  it("open link alone: the summary loads (nothing was ever sent), open-link entries by team, and the invite part is unchanged", async () => {
    const store = await seeded();
    store.openLink.push(open(), open({ id: "open-2", team_kind: "worship", rating: null, team_answers: {}, submitter_name: "Sam", submitted_at: "2026-11-30T09:00:00.000Z" }), open({ id: "open-3", service_date: "2026-11-22" }));
    const out = await loadSundayFeedbackSummary({ store, pco: pcoFake().deps, env: PCO_ENV, now: () => WED, flags: OPEN_ONLY });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.summary.counts).toEqual({ teams: 9, invited: 10, submitted: 1, missing: 9, openLinkEntries: 2 });
    expect(out.summary.openLink).toEqual([
      { teamKey: "welcoming", name: "Ushers", notes: [expect.objectContaining({ id: "open-1", name: "Thandi Nkosi", rating: 5, details: "A lovely morning" })] },
      { teamKey: "worship", name: expect.any(String), notes: [expect.objectContaining({ id: "open-2", name: "Sam", rating: null, details: null })] },
    ]);
    expect(out.summary.teams).toHaveLength(9);
    expect(out.summary.teams.find((t) => t.pcoTeamId === "2")!.notes).toHaveLength(1);
  });

  it("every open-link entry is kept, newest first, even several from the same person", async () => {
    const store = memoryStore();
    store.openLink.push(
      open({ id: "o1", submitted_at: "2026-11-30T08:00:00.000Z", team_answers: { details: "one" } }),
      open({ id: "o2", submitted_at: "2026-11-30T12:00:00.000Z", team_answers: { details: "two" } }),
      open({ id: "o3", submitted_at: "2026-11-30T10:00:00.000Z", team_answers: { details: "three" } }),
    );
    const out = await loadSundayFeedbackSummary({ store, env: {}, now: () => WED, flags: OPEN_ONLY });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.summary.openLink[0]!.notes.map((n) => n.id)).toEqual(["o2", "o3", "o1"]);
    expect(out.summary.counts.openLinkEntries).toBe(3);
  });

  it("with no invites at all (open link alone, no WhatsApp ever run) the open-link notes are the whole summary", async () => {
    const store = memoryStore();
    store.openLink.push(open());
    const out = await loadSundayFeedbackSummary({ store, env: {}, now: () => WED, flags: OPEN_ONLY });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.summary).toMatchObject({ teams: [], counts: { invited: 0, openLinkEntries: 1 }, namesPartial: false });
    expect(out.summary.openLink).toHaveLength(1);
  });

  it("WhatsApp + PCO active, open link off: still loads, open-link rows that exist are shown", async () => {
    const store = await seeded();
    store.openLink.push(open());
    const out = await loadSundayFeedbackSummary({ store, pco: pcoFake().deps, env: PCO_ENV, now: () => WED, flags: ON });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.summary.counts.openLinkEntries).toBe(1);
  });

  it.each([[{}], [{ feedbackEnabled: true }], [{ pcoSundaysEnabled: true }], [{ openLinkEnabled: false }]])("flags %j → off, no reads", async (flags) => {
    const store = await seeded();
    expect(await loadSundayFeedbackSummary({ store, env: {}, now: () => WED, flags })).toEqual({ status: "off" });
    expect(store.calls).toEqual([]);
  });

  it("an open-link row with a team_kind outside the nine is never shown or counted", async () => {
    const store = memoryStore();
    store.openLink.push(open({ team_kind: "parking" as never }));
    const out = await loadSundayFeedbackSummary({ store, env: {}, now: () => WED, flags: OPEN_ONLY });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.summary.openLink).toEqual([]);
    expect(out.summary.counts.openLinkEntries).toBe(0);
  });
});
