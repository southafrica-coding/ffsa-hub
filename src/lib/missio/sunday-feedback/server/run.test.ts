import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
import { DEFAULT_PCO_SUNDAYS_CONFIG } from "@/lib/missio/serve-join/pco-services";
import { hashSundayFeedbackToken } from "../hash";
import { inviteIsOpen } from "../load";
import { runSundayFeedbackRemind, runSundayFeedbackSend, runSundayFeedbackSummary, type RunDeps } from "./run";
import { memoryStore, type MemoryStore } from "./testing/memory-store";
import { PCO_ENV, PLAN_22, PLAN_29, pcoFake, type PcoFakeOptions } from "./testing/pco-fake";
import { senderFake } from "./testing/sender-fake";

const ON = { feedbackEnabled: true, pcoSundaysEnabled: true };
const MON_0800 = new Date("2026-11-30T06:00:00Z");
const MON_1800 = new Date("2026-11-30T16:00:00Z");
const TUE_0800 = new Date("2026-12-01T06:00:00Z");

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(args.map(String).join(" ")));
  }
});
afterEach(() => vi.restoreAllMocks());

function setup(
  opts: {
    now?: Date;
    flags?: RunDeps["flags"];
    env?: Record<string, string>;
    sender?: Parameters<typeof senderFake>[0];
    pco?: PcoFakeOptions;
    store?: MemoryStore;
    config?: typeof DEFAULT_PCO_SUNDAYS_CONFIG | null;
  } = {},
) {
  const store = opts.store ?? memoryStore();
  const wa = senderFake(opts.sender);
  const pco = pcoFake(opts.pco);
  let clock = opts.now ?? MON_0800;
  const deps: RunDeps = {
    store,
    sender: wa.sender,
    loadConfig: vi.fn(async () => (opts.config === undefined ? DEFAULT_PCO_SUNDAYS_CONFIG : opts.config)),
    pco: pco.deps,
    env: opts.env ?? PCO_ENV,
    now: () => clock,
    flags: opts.flags ?? ON,
  };
  return {
    store,
    wa,
    pco,
    deps,
    setNow(next: Date) {
      clock = next;
    },
  };
}

/** The raw token from a sent link. */
const tokenOf = (link: string) => link.split("/").at(-1)!;

const LEAD_PHONES = ["+27821110001", "+27821110002", "+27821110004", "+27821110005", "+27821110006", "+27821110007", "+27821110008"];

describe("flags", () => {
  it.each([
    ["both off (as shipped)", {}],
    ["feedback on, PCO Sundays off", { feedbackEnabled: true, pcoSundaysEnabled: false }],
    ["feedback off, PCO Sundays on", { feedbackEnabled: false, pcoSundaysEnabled: true }],
  ])("%s: every step is a no-op with no reads, writes, PCO or WhatsApp calls", async (_label, flags) => {
    const t = setup({ flags });
    expect(await runSundayFeedbackSend(t.deps)).toEqual({ status: "off", serviceDate: null, counts: null });
    t.setNow(MON_1800);
    expect(await runSundayFeedbackRemind(t.deps)).toMatchObject({ status: "off" });
    t.setNow(TUE_0800);
    expect(await runSundayFeedbackSummary(t.deps)).toMatchObject({ status: "off" });
    expect(t.store.calls).toEqual([]);
    expect(t.pco.requests).toEqual([]);
    expect(t.wa.prepared).toEqual([]);
    expect(t.deps.loadConfig).not.toHaveBeenCalled();
  });
});

describe("Monday send", () => {
  it("sends one personal link to each confirmed lead with a WhatsApp number, on all nine teams", async () => {
    const t = setup();
    const result = await runSundayFeedbackSend(t.deps);
    expect(result).toEqual({
      status: "done",
      serviceDate: "2026-11-29",
      counts: { due: 10, sent: 8, alreadyDone: 0, noPhone: 2, optedOut: 0, optOutUnknown: 0, failed: 0, raced: 0 },
    });
    expect(t.store.invites).toHaveLength(10);
    expect(new Set(t.store.invites.map((i) => i.pco_team_id)).size).toBe(9);
    expect(t.store.invites.every((i) => i.pco_plan_id === PLAN_29)).toBe(true);
    expect(t.wa.sends.map((s) => s.to).sort()).toEqual([...LEAD_PHONES, "+27821110001"].sort());
    expect(t.wa.sends.every((s) => s.kind === "send")).toBe(true);
    const av = t.wa.sends.find((s) => s.message.teamName === "Audio/Visual")!;
    expect(av.message).toMatchObject({ firstName: "Thandi", dateLabel: "Sunday 29 November" });
    expect(av.message.link).toMatch(/^https:\/\/hub\.test\/missio\/sunday-feedback\/[A-Za-z0-9_-]{43}$/);
  });

  it("stores only the SHA-256 of each token, never the raw token, a phone or a name", async () => {
    const t = setup();
    await runSundayFeedbackSend(t.deps);
    const stored = JSON.stringify(t.store.invites);
    for (const send of t.wa.sends) {
      const raw = tokenOf(send.message.link);
      expect(stored).not.toContain(raw);
      const invite = t.store.invites.find((i) => i.token_hash === hashSundayFeedbackToken(raw));
      expect(invite).toBeDefined();
      expect(invite!.status).toBe("sent");
      expect(invite!.expires_at).toBe("2026-12-05T21:59:59.000Z");
      expect(inviteIsOpen(invite!, hashSundayFeedbackToken(raw), MON_0800)).toBe(true);
    }
    expect(stored).not.toMatch(/\+27|082 |Thandi|Mokoena/);
    // Leads without a number stay pending with no token.
    const pending = t.store.invites.filter((i) => i.status === "pending");
    expect(pending.map((i) => i.pco_person_id).sort()).toEqual(["1003", "1009"]);
    expect(pending.every((i) => i.token_hash === null)).toBe(true);
  });

  it("never logs phones, names, person ids or tokens", async () => {
    const t = setup();
    t.wa.failFor(["+27821110004"]);
    await runSundayFeedbackSend(t.deps);
    const all = logs.join("\n");
    expect(all).not.toMatch(/\+27|Grace|Naidoo|1004/);
    for (const send of t.wa.sends) expect(all).not.toContain(tokenOf(send.message.link));
  });

  it("only GETs Planning Center, and reads phones live each run", async () => {
    const t = setup();
    await runSundayFeedbackSend(t.deps);
    expect(t.pco.requests.every((r) => r.method === "GET")).toBe(true);
    expect(t.pco.requests.filter((r) => r.url.includes("/people/v2/people"))).toHaveLength(1);
  });

  it("is idempotent: a second run sends nothing new", async () => {
    const t = setup();
    await runSundayFeedbackSend(t.deps);
    const first = t.wa.sends.length;
    const again = await runSundayFeedbackSend(t.deps);
    expect(t.wa.sends).toHaveLength(first);
    expect(again.counts).toMatchObject({ sent: 0, alreadyDone: 8, noPhone: 2 });
    expect(t.store.invites).toHaveLength(10);
  });

  it("two runs at once still message each lead once", async () => {
    const t = setup();
    const [a, b] = await Promise.all([runSundayFeedbackSend(t.deps), runSundayFeedbackSend(t.deps)]);
    expect(t.wa.sends).toHaveLength(8);
    expect(new Set(t.wa.sends.map((s) => `${s.to}:${s.message.teamName}`)).size).toBe(8);
    expect((a.counts?.sent ?? 0) + (b.counts?.sent ?? 0)).toBe(8);
  });

  it("a failed WhatsApp send is undone and retried on the next run", async () => {
    const t = setup();
    t.wa.failFor(["+27821110004"]);
    const first = await runSundayFeedbackSend(t.deps);
    expect(first.counts).toMatchObject({ sent: 7, failed: 1 });
    const kids = t.store.invites.find((i) => i.pco_person_id === "1004")!;
    expect(kids).toMatchObject({ status: "pending", token_hash: null, sent_at: null, expires_at: null });
    t.wa.failFor([]);
    const second = await runSundayFeedbackSend(t.deps);
    expect(second.counts).toMatchObject({ sent: 1, failed: 0 });
    expect(t.wa.sends.filter((s) => s.to === "+27821110004")).toHaveLength(1);
  });

  it("anyone who sent STOP is never messaged and their invite is cancelled", async () => {
    const t = setup({ sender: { optedOut: ["+27821110006"] } });
    const result = await runSundayFeedbackSend(t.deps);
    expect(result.counts).toMatchObject({ optedOut: 1, sent: 7 });
    expect(t.wa.sends.some((s) => s.to === "+27821110006")).toBe(false);
    expect(t.store.invites.find((i) => i.pco_person_id === "1006")!.status).toBe("cancelled");
  });

  it("a STOP on the thread matches even when PCO has the number as +270… or +27 (0)…", async () => {
    // PCO: 1004 "+270821110004", 1006 "+27 (0)82 111 0006"; the threads are keyed +27821110004 / +27821110006.
    const t = setup({ sender: { optedOut: ["+27821110004", "+27821110006"] } });
    const result = await runSundayFeedbackSend(t.deps);
    expect(result.counts).toMatchObject({ optedOut: 2, sent: 6 });
    expect(t.wa.sends.some((s) => s.to.startsWith("+270") || s.to.includes(" "))).toBe(false);
    for (const id of ["1004", "1006"]) expect(t.store.invites.find((i) => i.pco_person_id === id)!.status).toBe("cancelled");
  });

  it("a non-numeric PCO plan id fails 472's digits CHECK, so nothing is sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const t = setup({ pco: { plans: [["P29", "2026-11-29T07:30:00Z"]] } });
    const result = await runSundayFeedbackSend(t.deps);
    expect(result.status).not.toBe("done");
    expect(t.store.invites).toEqual([]);
    expect(t.wa.sends).toEqual([]);
  });

  it("if the opt-out check fails, it doesn't send and leaves the invite for the next run", async () => {
    const t = setup({ sender: { unknown: ["+27821110006"] } });
    const result = await runSundayFeedbackSend(t.deps);
    expect(result.counts).toMatchObject({ optOutUnknown: 1, sent: 7 });
    expect(t.store.invites.find((i) => i.pco_person_id === "1006")!.status).toBe("pending");
  });

  it("no plan on last Sunday → nothing written or sent", async () => {
    const t = setup({ pco: { plans: [[PLAN_22, "2026-11-22T07:30:00Z"]] } });
    expect(await runSundayFeedbackSend(t.deps)).toEqual({ status: "no_plan", serviceDate: "2026-11-29", counts: null });
    expect(t.store.invites).toEqual([]);
    expect(t.wa.sends).toEqual([]);
  });

  it("refuses outside its window, on previews, without PCO credentials or an approved template", async () => {
    const sunday = setup({ now: new Date("2026-12-06T08:00:00Z") });
    expect((await runSundayFeedbackSend(sunday.deps)).status).toBe("not_time");
    const preview = setup({ env: { ...PCO_ENV, VERCEL_ENV: "preview" } });
    expect((await runSundayFeedbackSend(preview.deps)).status).toBe("preview");
    const noPco = setup({ env: {} });
    expect((await runSundayFeedbackSend(noPco.deps)).status).toBe("not_configured");
    const noTemplate = setup({ sender: { ready: "template_unavailable" } });
    expect((await runSundayFeedbackSend(noTemplate.deps)).status).toBe("template_unavailable");
    const noWa = setup({ sender: { ready: false } });
    expect((await runSundayFeedbackSend(noWa.deps)).status).toBe("not_ready");
    for (const t of [sunday, preview, noPco, noTemplate, noWa]) {
      expect(t.store.invites).toEqual([]);
      expect(t.pco.requests).toEqual([]);
      expect(t.wa.sends).toEqual([]);
    }
  });

  it("PCO down or no config → unavailable, nothing sent", async () => {
    const down = setup({ pco: { failAll: true } });
    expect((await runSundayFeedbackSend(down.deps)).status).toBe("unavailable");
    const noConfig = setup({ config: null });
    expect((await runSundayFeedbackSend(noConfig.deps)).status).toBe("unavailable");
    expect(down.wa.sends).toEqual([]);
    expect(noConfig.wa.sends).toEqual([]);
  });

  it("someone taken off the plan after Monday's invite isn't sent a pending link later", async () => {
    const t = setup({ sender: { unknown: ["+27821110006"] } });
    await runSundayFeedbackSend(t.deps); // 1006 stays pending
    const withoutLerato = (await import("./testing/pco-fake")).MEMBERS.filter((m) => m.person !== "1006");
    const t2 = setup({ store: t.store, pco: { members: withoutLerato } });
    const again = await runSundayFeedbackSend(t2.deps);
    expect(again.counts?.sent).toBe(0);
    expect(t2.wa.sends).toEqual([]);
  });
});

describe("team_name on every invite insert (472 @ d4da6f84)", () => {
  const REAL = {
    "1": "Audio/Visual",
    "2": "Setup/Teardown Team",
    "3": "Ushers",
    "4": "Kids Ministry",
    "5": "Intercession",
    "6": "Hospitality",
    "7": "Worship Team",
    "8": "Service Leaders",
    "9": "Host",
  } as Record<string, string>;

  it("every invite carries its team's name, PCO-only teams (Worship Team, Service Leaders, Host) included", async () => {
    const t = setup();
    await runSundayFeedbackSend(t.deps);
    expect(t.store.invites).toHaveLength(10);
    for (const invite of t.store.invites) expect(invite.team_name).toBe(REAL[invite.pco_team_id]);
    expect(t.store.invites.filter((i) => i.hub_team_id === null).map((i) => i.team_name).sort()).toEqual(
      ["Host", "Host", "Service Leaders", "Worship Team"].sort(),
    );
  });

  it("the live PCO name wins over the team map's name (normalised); a blank PCO name that matches no map entry stores 'PCO team <id>'", async () => {
    const t = setup({ pco: { teamNames: { "1": "  AUDIO/visual  (old)" } } });
    await runSundayFeedbackSend(t.deps);
    expect(t.store.invites.find((i) => i.pco_team_id === "1")!.team_name).toBe("AUDIO/visual (old)");
    const blank = setup({ pco: { teamNames: { "1": " \u200c\u2060 " } } });
    await runSundayFeedbackSend(blank.deps);
    expect(blank.store.invites.find((i) => i.pco_team_id === "1")!.team_name).toBe("PCO team 1");
  });

  it("an unmapped team's live name is trimmed (any whitespace) and cut to 120 code points", async () => {
    const t = setup({ pco: { teamNames: { "9": "\u200b\u00a0 " + "😀".repeat(130) + " \ufeff" } } });
    await runSundayFeedbackSend(t.deps);
    for (const invite of t.store.invites.filter((i) => i.pco_team_id === "9")) {
      expect(invite.team_name).toBe("😀".repeat(120));
      expect(invite.team_name).toBe(invite.team_name.trim());
    }
  });

  it("a blank team name falls back to 'PCO team <id>' (the CHECK can't fail) and the message says 'your team'", async () => {
    const t = setup({ pco: { teamNames: { "9": " \u200b\u00a0 " } } });
    const result = await runSundayFeedbackSend(t.deps);
    expect(result.status).toBe("done");
    const host = t.store.invites.filter((i) => i.pco_team_id === "9");
    expect(host.map((i) => i.team_name)).toEqual(["PCO team 9", "PCO team 9"]);
    const toThandi = t.wa.sends.filter((s) => s.to === "+27821110001").map((s) => s.message.teamName).sort();
    expect(toThandi).toEqual(["Audio/Visual", "your team"]);
  });

  it("a send retried after a PCO rename uses the stored team_name, matching the reminder, form and summary", async () => {
    const t = setup();
    t.wa.failFor(["+27821110008"]);
    await runSundayFeedbackSend(t.deps);
    const leaders = t.store.invites.find((i) => i.pco_team_id === "8" && i.pco_person_id === "1008")!;
    expect(leaders).toMatchObject({ status: "pending", team_name: "Service Leaders" });
    const renamed = setup({ store: t.store, pco: { teamNames: { "8": "Leaders (renamed)" } } });
    await runSundayFeedbackSend(renamed.deps);
    const retried = renamed.wa.sends.filter((s) => s.to === "+27821110008").map((s) => s.message.teamName);
    expect(retried).toEqual(["Service Leaders"]);
    expect(t.store.invites.find((i) => i.id === leaders.id)).toMatchObject({ status: "sent", team_name: "Service Leaders" });
    expect(renamed.wa.sends.some((s) => s.message.teamName === "Leaders (renamed)")).toBe(false);
  });

  it("the reminder uses the name stored on Monday, even if PCO renames the team", async () => {
    const t = setup();
    await runSundayFeedbackSend(t.deps);
    t.wa.sends.length = 0;
    const renamed = setup({ store: t.store, now: MON_1800, pco: { teamNames: { "8": "Leaders (renamed)" } } });
    await runSundayFeedbackRemind(renamed.deps);
    expect(renamed.wa.sends.find((s) => s.to === "+27821110008")!.message.teamName).toBe("Service Leaders");
    expect(renamed.pco.requests.some((r) => r.url.includes("/teams"))).toBe(false);
  });
});

describe("Monday 18:00 reminder", () => {
  async function afterMonday() {
    const t = setup();
    await runSundayFeedbackSend(t.deps);
    const mondayLinks = new Map(t.wa.sends.map((s) => [s.to + s.message.teamName, tokenOf(s.message.link)]));
    t.wa.sends.length = 0;
    t.setNow(MON_1800);
    return { t, mondayLinks };
  }

  it("reminds only leads who were sent a link and haven't replied, with a fresh token", async () => {
    const { t, mondayLinks } = await afterMonday();
    const replied = t.store.invites.find((i) => i.pco_person_id === "1002")!;
    Object.assign(replied, { status: "submitted", submitted_at: "2026-11-30T09:00:00.000Z" });
    const result = await runSundayFeedbackRemind(t.deps);
    expect(result.counts).toMatchObject({ due: 7, sent: 7, failed: 0 });
    expect(t.wa.sends.every((s) => s.kind === "remind")).toBe(true);
    expect(t.wa.sends.some((s) => s.to === "+27821110002")).toBe(false);
    expect(t.wa.sends.some((s) => s.message.teamName === "Audio/Visual")).toBe(true);
    for (const send of t.wa.sends) {
      const fresh = tokenOf(send.message.link);
      const old = mondayLinks.get(send.to + send.message.teamName)!;
      expect(fresh).not.toBe(old);
      const invite = t.store.invites.find((i) => i.token_hash === hashSundayFeedbackToken(fresh))!;
      expect(invite.status).toBe("reminded");
      expect(invite.expires_at).toBe("2026-12-05T21:59:59.000Z");
      // The Monday link stops working once the reminder has gone.
      expect(inviteIsOpen(invite, hashSundayFeedbackToken(old), MON_1800)).toBe(false);
      expect(inviteIsOpen(invite, hashSundayFeedbackToken(fresh), MON_1800)).toBe(true);
    }
  });

  it("is idempotent: a second reminder run sends nothing", async () => {
    const { t } = await afterMonday();
    await runSundayFeedbackRemind(t.deps);
    const count = t.wa.sends.length;
    const again = await runSundayFeedbackRemind(t.deps);
    expect(t.wa.sends).toHaveLength(count);
    expect(again.counts).toMatchObject({ due: 0, sent: 0 });
  });

  it("a failed reminder restores the Monday link", async () => {
    const { t, mondayLinks } = await afterMonday();
    t.wa.failFor(["+27821110005"]);
    const result = await runSundayFeedbackRemind(t.deps);
    expect(result.counts).toMatchObject({ failed: 1 });
    const invite = t.store.invites.find((i) => i.pco_person_id === "1005")!;
    expect(invite).toMatchObject({ status: "sent", reminded_at: null });
    const monday = mondayLinks.get("+27821110005Intercession")!;
    expect(invite.token_hash).toBe(hashSundayFeedbackToken(monday));
  });

  it("only runs Mon 18:00 – Tue 07:59 SAST: not before 18:00, not once the summary time has come, not at the old Tue 18:00", async () => {
    const { t } = await afterMonday();
    for (const iso of ["2026-11-30T15:59:00Z", "2026-12-01T06:00:00Z", "2026-12-01T16:00:00Z", "2026-12-02T16:00:00Z"]) {
      t.setNow(new Date(iso));
      expect((await runSundayFeedbackRemind(t.deps)).status, iso).toBe("not_time");
    }
    expect(t.wa.sends).toEqual([]);
    t.setNow(new Date("2026-12-01T05:59:00Z")); // Tue 07:59: a late cron still works
    expect((await runSundayFeedbackRemind(t.deps)).status).toBe("done");
    expect(t.wa.sends).toHaveLength(8);
  });

  it("the same Monday: only invites for last Sunday that are still 'sent'; submitted, cancelled, expired and older Sundays are skipped", async () => {
    const { t } = await afterMonday();
    const by = (person: string) => t.store.invites.find((i) => i.pco_person_id === person)!;
    Object.assign(by("1001"), { status: "submitted", submitted_at: "2026-11-30T09:00:00.000Z" });
    Object.assign(by("1002"), { status: "cancelled" });
    Object.assign(by("1004"), { status: "expired" });
    // An invite from the Sunday before (e.g. a stuck 'sent' row): never reminded.
    await t.store.ensureInvites([
      { orgId: t.store.invites[0]!.org_id, serviceDate: "2026-11-22", pcoPlanId: PLAN_22, pcoTeamId: "1", pcoPersonId: "4001", hubTeamId: null, teamName: "Old", position: "Lead" },
    ]);
    Object.assign(t.store.invites.find((i) => i.pco_person_id === "4001")!, { status: "sent", token_hash: "f".repeat(64), expires_at: "2026-12-05T21:59:59.000Z", sent_at: "2026-11-23T06:00:00.000Z" });
    const result = await runSundayFeedbackRemind(t.deps);
    expect(result.serviceDate).toBe("2026-11-29");
    expect(result.counts).toMatchObject({ due: 7 - 2, sent: 7 - 2, failed: 0 });
    const reminded = new Set(t.wa.sends.map((s) => s.to));
    expect(t.wa.sends.some((x) => x.to === "+27821110001" && x.message.teamName === "Audio/Visual")).toBe(false); // submitted (her Host invite is still due)
    expect(t.wa.sends.some((x) => x.to === "+27821110001" && x.message.teamName === "Host")).toBe(true);
    expect(reminded.has("+27821110002")).toBe(false); // cancelled
    expect(reminded.has("+27821110004")).toBe(false); // expired
    expect(by("4001").status).toBe("sent"); // last week's untouched
    expect(by("4001").token_hash).toBe("f".repeat(64));
  });

  it("skips a link that went out less than 2 hours ago (a retried Monday send is not chased at once)", async () => {
    const t = setup();
    t.wa.failFor(["+27821110004"]);
    await runSundayFeedbackSend(t.deps); // 08:00: one failure, left pending
    t.wa.failFor([]);
    t.setNow(new Date("2026-11-30T15:30:00Z")); // Mon 17:30: the retry
    await runSundayFeedbackSend(t.deps);
    expect(t.store.invites.find((i) => i.pco_person_id === "1004")).toMatchObject({ status: "sent", sent_at: "2026-11-30T15:30:00.000Z" });
    t.wa.sends.length = 0;
    t.setNow(MON_1800); // 30 minutes later
    const result = await runSundayFeedbackRemind(t.deps);
    expect(result.counts).toMatchObject({ due: 7, sent: 7 });
    expect(t.wa.sends.some((s) => s.to === "+27821110004")).toBe(false);
    expect(t.store.invites.find((i) => i.pco_person_id === "1004")!.status).toBe("sent");
    // ...but a link sent at 08:00 is 10 hours old by 18:00 and is reminded.
    expect(t.wa.sends.some((s) => s.to === "+27821110001")).toBe(true);
  });
});

describe("Tuesday 08:00 summary step", () => {
  it("reports counts only and sends nothing", async () => {
    const t = setup();
    await runSundayFeedbackSend(t.deps);
    Object.assign(t.store.invites.find((i) => i.pco_person_id === "1002")!, {
      status: "submitted",
      submitted_at: "2026-11-30T09:00:00.000Z",
    });
    t.wa.sends.length = 0;
    t.setNow(TUE_0800);
    const result = await runSundayFeedbackSummary(t.deps);
    expect(result).toEqual({
      status: "done",
      serviceDate: "2026-11-29",
      counts: { teams: 9, invited: 10, submitted: 1, missing: 9, openLinkEntries: 0 },
    });
    expect(t.wa.sends).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(/\+27|Thandi|100\d/);
  });

  it("doesn't run before Tuesday 08:00 SAST (Mon 18:00 and Tue 07:59 are too early)", async () => {
    for (const iso of ["2026-11-30T16:00:00Z", "2026-12-01T05:59:00Z"]) {
      const t = setup({ now: new Date(iso) });
      expect((await runSundayFeedbackSummary(t.deps)).status, iso).toBe("not_time");
      expect(t.store.calls).toEqual([]);
    }
  });

  it("a whole week: Mon 08:00 send, Mon 18:00 reminder, Tue 08:00 summary on the same Sunday's invites", async () => {
    const t = setup();
    await runSundayFeedbackSend(t.deps); // Mon 06:00 UTC
    expect(t.wa.sends.map((s) => s.kind)).toEqual(Array(8).fill("send"));
    // Someone replies during the day; last week's row must not leak into this summary.
    Object.assign(t.store.invites.find((i) => i.pco_person_id === "1001")!, { status: "submitted", submitted_at: "2026-11-30T12:00:00.000Z" });
    await t.store.ensureInvites([
      { orgId: t.store.invites[0]!.org_id, serviceDate: "2026-11-22", pcoPlanId: PLAN_22, pcoTeamId: "1", pcoPersonId: "4001", hubTeamId: null, teamName: "Old", position: "Lead" },
    ]);
    t.wa.sends.length = 0;
    t.setNow(MON_1800); // 16:00 UTC
    const remind = await runSundayFeedbackRemind(t.deps);
    expect(remind).toMatchObject({ status: "done", serviceDate: "2026-11-29" });
    expect(t.wa.sends.every((s) => s.kind === "remind")).toBe(true);
    expect(t.wa.sends.some((s) => s.to === "+27821110001" && s.message.teamName === "Audio/Visual")).toBe(false);
    // A second run in the window sends nothing.
    t.setNow(new Date("2026-12-01T05:00:00Z"));
    const sentBefore = t.wa.sends.length;
    expect((await runSundayFeedbackRemind(t.deps)).counts).toMatchObject({ due: 0, sent: 0 });
    expect(t.wa.sends).toHaveLength(sentBefore);
    // Tuesday 06:00 UTC: the summary covers that Sunday's invites (reminded ones included), not last week's.
    t.setNow(TUE_0800);
    const summary = await runSundayFeedbackSummary(t.deps);
    expect(summary).toMatchObject({ status: "done", serviceDate: "2026-11-29" });
    expect(summary.counts).toEqual({ teams: 9, invited: 10, submitted: 1, missing: 9, openLinkEntries: 0 });
    expect(t.wa.sends).toHaveLength(sentBefore); // the summary sends nothing
  });
});

/**
 * The Tuesday summary is the read side: it runs when the WhatsApp feedback is
 * active (both flags) OR the open link is on. Send and remind only ever run on
 * both WhatsApp and PCO flags. Every flag combination, 2^3.
 */
describe("flag combinations: summary (read) vs send and remind (WhatsApp)", () => {
  const combos = [false, true].flatMap((feedbackEnabled) =>
    [false, true].flatMap((pcoSundaysEnabled) => [false, true].map((openLinkEnabled) => ({ feedbackEnabled, pcoSundaysEnabled, openLinkEnabled })))
  );
  const label = (c: (typeof combos)[number]) =>
    `whatsapp=${c.feedbackEnabled ? "on" : "off"} pco=${c.pcoSundaysEnabled ? "on" : "off"} open=${c.openLinkEnabled ? "on" : "off"}`;

  it.each(combos)("summary step, %o", async (flags) => {
    const t = setup({ flags, now: TUE_0800 });
    const orgId = (await t.store.missioOrgId())!;
    t.store.openLink.push({
      id: "open-1",
      org_id: orgId,
      service_date: "2026-11-29",
      team_kind: "welcoming",
      submitter_name: "Thandi",
      rating: 4,
      team_answers: { details: "Great morning" },
      submitted_at: "2026-11-30T08:00:00.000Z",
    });
    t.store.calls.length = 0;
    const result = await runSundayFeedbackSummary(t.deps);
    const readSide = (flags.feedbackEnabled && flags.pcoSundaysEnabled) || flags.openLinkEnabled;
    if (readSide) {
      expect(result, label(flags)).toEqual({
        status: "done",
        serviceDate: "2026-11-29",
        counts: { teams: 0, invited: 0, submitted: 0, missing: 0, openLinkEntries: 1 },
      });
    } else {
      expect(result, label(flags)).toEqual({ status: "off", serviceDate: null, counts: null });
      expect(t.store.calls, label(flags)).toEqual([]);
    }
    // The summary never sends, whatever is on.
    expect(t.wa.prepared).toEqual([]);
    expect(t.pco.requests).toEqual([]);
    expect(logs.join("\n")).not.toMatch(/Thandi|Great morning/);
  });

  it.each(combos)("send and remind steps, %o", async (flags) => {
    const t = setup({ flags, now: MON_0800 });
    const send = await runSundayFeedbackSend(t.deps);
    t.setNow(MON_1800);
    const remind = await runSundayFeedbackRemind(t.deps);
    if (flags.feedbackEnabled && flags.pcoSundaysEnabled) {
      expect(send.status, label(flags)).toBe("done");
      expect(remind.status, label(flags)).toBe("done");
    } else {
      // The open link alone (or any partial WhatsApp setup) never turns on a send or a reminder.
      expect(send, label(flags)).toEqual({ status: "off", serviceDate: null, counts: null });
      expect(remind, label(flags)).toMatchObject({ status: "off" });
      expect(t.wa.prepared, label(flags)).toEqual([]);
      expect(t.pco.requests, label(flags)).toEqual([]);
      expect(t.store.calls, label(flags)).toEqual([]);
    }
  });

  it("open link on, env-driven (no overrides): only the exact string 'true' counts", async () => {
    for (const [value, on] of [["true", true], ["TRUE", false], ["1", false], [" true", false], ["", false]] as const) {
      const t = setup({ env: { ...PCO_ENV, MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: value }, flags: {}, now: TUE_0800 });
      const result = await runSundayFeedbackSummary(t.deps);
      expect(result.status, `value=${JSON.stringify(value)}`).toBe(on ? "done" : "off");
    }
  });
});
