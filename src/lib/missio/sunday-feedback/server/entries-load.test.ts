import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { DEFAULT_PCO_SUNDAYS_CONFIG } from "@/lib/missio/serve-join/pco-services";
import { runSundayFeedbackSend } from "./run";
import { ENTRIES_MAX_DAYS, loadFeedbackEntries, resolveEntriesRange } from "./entries-load";
import { memoryStore, type MemoryStore } from "./testing/memory-store";
import { PCO_ENV, pcoFake } from "./testing/pco-fake";
import { senderFake } from "./testing/sender-fake";

const ON = { feedbackEnabled: true, pcoSundaysEnabled: true };
const OPEN_ONLY = { openLinkEnabled: true };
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
  return { store, invite };
}

function openRow(store: MemoryStore, over: Partial<MemoryStore["openLink"][number]> = {}) {
  store.openLink.push({
    id: `open-${store.openLink.length + 1}`,
    org_id: "org-missio",
    service_date: "2026-11-29",
    team_kind: "welcoming",
    submitter_name: "Thandi Nkosi",
    rating: 5,
    team_answers: { details: "A lovely morning" },
    submitted_at: "2026-11-30T10:00:00.000Z",
    ...over,
  });
}

const load = (store: MemoryStore, query = {}, extra: Partial<Parameters<typeof loadFeedbackEntries>[0]> = {}) =>
  loadFeedbackEntries({ store, pco: pcoFake().deps, env: PCO_ENV, now: () => WED, flags: OPEN_ONLY, ...extra }, query);

describe("resolveEntriesRange", () => {
  it("defaults to the Sunday this week's feedback is about", () => {
    expect(resolveEntriesRange({}, WED)).toEqual({ from: "2026-11-29", to: "2026-11-29" });
  });
  it("accepts a Sunday, or a from/to range up to 91 days", () => {
    expect(resolveEntriesRange({ sunday: "2026-11-22" }, WED)).toEqual({ from: "2026-11-22", to: "2026-11-22" });
    expect(resolveEntriesRange({ from: "2026-11-01", to: "2026-11-29" }, WED)).toEqual({ from: "2026-11-01", to: "2026-11-29" });
    expect(ENTRIES_MAX_DAYS).toBe(91);
    expect(resolveEntriesRange({ from: "2026-08-01", to: "2026-10-31" }, WED)).toEqual({ from: "2026-08-01", to: "2026-10-31" });
  });
  it.each([
    [{ sunday: "2026-11-30" }],
    [{ sunday: "nope" }],
    [{ sunday: "2026-11-29", from: "2026-11-01", to: "2026-11-29" }],
    [{ from: "2026-11-01" }],
    [{ to: "2026-11-29" }],
    [{ from: "2026-11-29", to: "2026-11-01" }],
    [{ from: "2026-02-30", to: "2026-03-01" }],
    [{ from: "2026-08-01", to: "2026-11-01" }],
  ])("%j is invalid", (query) => {
    expect(resolveEntriesRange(query, WED)).toBeNull();
  });
});

describe("loadFeedbackEntries", () => {
  it("is off (no reads) unless the WhatsApp feedback is active or the open link is on", async () => {
    const { store } = await seeded();
    for (const flags of [{}, { feedbackEnabled: true }, { pcoSundaysEnabled: true }, { openLinkEnabled: false }]) {
      expect(await load(store, {}, { flags, env: {} })).toEqual({ status: "off" });
    }
    expect(store.calls).toEqual([]);
  });

  it.each([["open link alone", OPEN_ONLY], ["WhatsApp + PCO", ON]])("%s: on", async (_l, flags) => {
    const { store } = await seeded();
    const res = await load(store, {}, { flags });
    expect(res.status).toBe("ok");
  });

  it("merges invite and open-link notes per team, with all nine teams listed and PCO names live", async () => {
    const { store } = await seeded();
    openRow(store);
    openRow(store, { id: "open-2", team_kind: "setup-and-set-down", submitter_name: "Lerato", rating: null, team_answers: {}, submitted_at: "2026-11-30T11:00:00.000Z" });
    const res = await load(store);
    if (res.status !== "ok") throw new Error("expected ok");
    expect(res.result.range).toEqual({ from: "2026-11-29", to: "2026-11-29" });
    const [sunday] = res.result.sundays;
    expect(sunday!.serviceDate).toBe("2026-11-29");
    expect(sunday!.serviceDateLabel).toBe("Sunday 29 November");
    const keys = sunday!.teams.map((t) => t.teamKey);
    expect(keys.slice(0, 9)).toEqual([
      "tech-team", "setup-and-set-down", "welcoming", "kids-church", "intercession", "hospitality", "worship", "service-leaders", "host",
    ]);
    const setup = sunday!.teams.find((t) => t.teamKey === "setup-and-set-down")!;
    expect(setup.answered).toBe(true);
    expect(setup.counts).toMatchObject({ entries: 2, invite: 1, openLink: 1 });
    const invite = setup.entries.find((e) => e.source === "invite")!;
    expect(invite).toMatchObject({ overall: 4, wentWell: "Load-in was quick", improve: "More hands at teardown", position: expect.any(String) });
    expect(invite.submitterName).toEqual(expect.any(String)); // the PCO name, read live
    expect(res.result.namesPartial).toBe(false);
    const open = setup.entries.find((e) => e.source === "open_link")!;
    expect(open).toMatchObject({ submitterName: "Lerato", overall: null, details: null, wentWell: null, displayName: "Setup" });
    const welcoming = sunday!.teams.find((t) => t.teamKey === "welcoming")!;
    expect(welcoming.entries[0]).toMatchObject({ source: "open_link", submitterName: "Thandi Nkosi", overall: 5, details: "A lovely morning" });
    expect(sunday!.teams.find((t) => t.teamKey === "worship")).toMatchObject({ answered: false, entries: [], lastRemindedAt: null, nextAllowedAt: null });
  });

  it("append-only history: the same person submitting several times for the same team and Sunday gives every entry, newest first, and the team counts as answered", async () => {
    const { store } = await seeded();
    const at = (n: number) => `2026-11-30T1${n}:00:00.000Z`;
    openRow(store, { id: "open-a", submitter_name: "Sipho", rating: 2, team_answers: { details: "First thoughts" }, submitted_at: at(0) });
    openRow(store, { id: "open-b", submitter_name: "sipho ", rating: 4, team_answers: { details: "Second thoughts" }, submitted_at: at(2) });
    openRow(store, { id: "open-c", submitter_name: "Sipho", rating: 5, team_answers: { details: "Third thoughts" }, submitted_at: at(1) });
    const res = await load(store);
    if (res.status !== "ok") throw new Error("expected ok");
    const welcoming = res.result.sundays[0]!.teams.find((t) => t.teamKey === "welcoming")!;
    expect(welcoming.answered).toBe(true);
    expect(welcoming.counts).toMatchObject({ entries: 3, openLink: 3 });
    expect(welcoming.entries.map((e) => e.id)).toEqual(["open-b", "open-c", "open-a"]);
    expect(welcoming.entries.map((e) => e.details)).toEqual(["Second thoughts", "Third thoughts", "First thoughts"]);
    // Invite and open-link entries share one newest-first list.
    const setup = res.result.sundays[0]!.teams.find((t) => t.teamKey === "setup-and-set-down")!;
    expect(setup.entries.map((e) => e.submittedAt)).toEqual([...setup.entries.map((e) => e.submittedAt)].sort().reverse());
  });

  it("without Planning Center credentials the notes still load, names null and namesPartial true", async () => {
    const { store } = await seeded();
    const res = await load(store, {}, { env: {} });
    if (res.status !== "ok") throw new Error("expected ok");
    expect(res.result.namesPartial).toBe(true);
    const invite = res.result.sundays[0]!.teams.flatMap((t) => t.entries).find((e) => e.source === "invite")!;
    expect(invite.submitterName).toBeNull();
  });

  it("lastRemindedAt and nextAllowedAt come from finished reminder rows only; nextAllowedAt is null once the cooldown has passed", async () => {
    const { store } = await seeded();
    store.reminders.push(
      { id: "r1", org_id: "org-missio", service_date: "2026-11-29", team_kind: "worship", reminded_at: "2026-12-02T01:00:00.000Z", channels: ["email"] },
      { id: "r2", org_id: "org-missio", service_date: "2026-11-29", team_kind: "worship", reminded_at: "2026-12-02T05:00:00.000Z", channels: [] }, // in flight: ignored
      { id: "r3", org_id: "org-missio", service_date: "2026-11-29", team_kind: "host", reminded_at: "2026-12-01T01:00:00.000Z", channels: ["email"] }, // 29 h ago
    );
    const res = await load(store);
    if (res.status !== "ok") throw new Error("expected ok");
    const teams = res.result.sundays[0]!.teams;
    expect(teams.find((t) => t.teamKey === "worship")).toMatchObject({
      lastRemindedAt: "2026-12-02T01:00:00.000Z",
      nextAllowedAt: "2026-12-02T07:00:00.000Z",
    });
    expect(teams.find((t) => t.teamKey === "host")).toMatchObject({ lastRemindedAt: "2026-12-01T01:00:00.000Z", nextAllowedAt: null });
  });

  it("a range returns every Sunday newest first, each with all nine teams", async () => {
    const { store } = await seeded();
    openRow(store, { service_date: "2026-11-22" });
    const res = await load(store, { from: "2026-11-15", to: "2026-11-29" });
    if (res.status !== "ok") throw new Error("expected ok");
    expect(res.result.sundays.map((s) => s.serviceDate)).toEqual(["2026-11-29", "2026-11-22", "2026-11-15"]);
    expect(res.result.sundays.every((s) => s.teams.length >= 9)).toBe(true);
    expect(res.result.sundays[1]!.counts.openLink).toBe(1);
  });

  it("an invalid query is invalid_input; no organisation is no_org", async () => {
    const { store } = await seeded();
    expect(await load(store, { sunday: "2026-12-01" })).toEqual({ status: "invalid_input" });
    expect(await load(memoryStore({ orgId: null }))).toEqual({ status: "no_org" });
  });

  it("reads before migration 475/477 still work (the store returns [] for the missing pieces)", async () => {
    const { store } = await seeded();
    store.openLink.length = 0;
    store.reminders.length = 0;
    const res = await load(store);
    expect(res.status).toBe("ok");
  });
});
