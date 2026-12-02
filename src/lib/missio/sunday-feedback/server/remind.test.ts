import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { SUNDAY_FEEDBACK_TEAM_KINDS } from "../teams";
import { REMIND_COOLDOWN_MS } from "./entries";
import { remindTeam, reminderMessage, type FindLeadsResult, type RemindDeps, type RemindLead } from "./remind";
import { memoryStore, type MemoryStore } from "./testing/memory-store";

const NOW = new Date("2026-11-30T06:00:00.000Z"); // Mon 08:00 SAST, the day after the Sunday
const SUNDAY = "2026-11-29";
const OPEN = { MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: "true" };
const OPEN_AND_WA = { ...OPEN, MISSIO_SUNDAY_FEEDBACK_ENABLED: "true" };
const LEAD: RemindLead = { firstName: "Thandi", email: "thandi@example.org", hubUserId: "user-1" };

/** Everything is a mock: no email, notification, WhatsApp, PCO or database call can leave the test. */
function setup(
  opts: {
    env?: Record<string, string>;
    leads?: FindLeadsResult;
    store?: MemoryStore;
    sendEmail?: (to: string) => boolean;
    notify?: (userId: string) => boolean;
    at?: Date;
  } = {},
) {
  const store = opts.store ?? memoryStore();
  let clock = opts.at ?? NOW;
  const emails: Array<{ to: string; subject: string; text: string; html: string }> = [];
  const notes: Array<{ userId: string; title: string; link: string }> = [];
  const findLeads = vi.fn(async () => opts.leads ?? ({ status: "ok", leads: [LEAD] } as FindLeadsResult));
  const deps: RemindDeps = {
    store,
    findLeads,
    async sendEmail(to, message) {
      if (opts.sendEmail && !opts.sendEmail(to)) return false;
      emails.push({ to, subject: message.subject, text: message.text, html: message.html });
      return true;
    },
    async notify(userId, message) {
      if (opts.notify && !opts.notify(userId)) return false;
      notes.push({ userId, title: message.title, link: message.link });
      return true;
    },
    env: opts.env ?? OPEN,
    now: () => clock,
  };
  const remind = (input: Partial<Parameters<typeof remindTeam>[1]> = {}) =>
    remindTeam(deps, { serviceDate: SUNDAY, team: "welcoming", actorId: "pastor-1", ...input });
  return { store, deps, emails, notes, findLeads, remind, setNow: (d: Date) => void (clock = d) };
}

const iso = (ms: number) => new Date(ms).toISOString();

describe("flag", () => {
  it.each([undefined, "1", "TRUE", " true", "false", ""])("open link %j → 404 not_enabled and nothing is read, claimed or sent", async (value) => {
    const t = setup({ env: value === undefined ? {} : { MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: value, MISSIO_SUNDAY_FEEDBACK_ENABLED: "true" } });
    expect(await t.remind()).toEqual({ status: 404, error: "not_enabled" });
    expect(t.store.calls).toEqual([]);
    expect(t.findLeads).not.toHaveBeenCalled();
    expect(t.emails).toEqual([]);
    expect(t.notes).toEqual([]);
  });

  it("the WhatsApp feedback flag alone does not enable it", async () => {
    const t = setup({ env: { MISSIO_SUNDAY_FEEDBACK_ENABLED: "true", PCO_SUNDAYS_ENABLED: "true" } });
    expect((await t.remind()).status).toBe(404);
  });
});

describe("request validation (400 invalid_request)", () => {
  it.each([
    ["no date", { serviceDate: undefined }],
    ["not a date", { serviceDate: "yesterday" }],
    ["not a Sunday", { serviceDate: "2026-11-30" }],
    ["a Sunday that hasn't happened", { serviceDate: "2026-12-06" }],
    ["a Sunday whose link has expired", { serviceDate: "2026-11-15" }],
    ["no team", { team: undefined }],
    ["an unknown team", { team: "parking" }],
    ["a team in the wrong case", { team: "Worship" }],
    ["a team that isn't a string", { team: ["worship"] }],
  ])("%s", async (_label, input) => {
    const t = setup();
    expect(await t.remind(input as never)).toEqual({ status: 400, error: "invalid_request" });
    expect(t.findLeads).not.toHaveBeenCalled();
    expect(t.store.reminders).toEqual([]);
  });

  it("today's Sunday is allowed (the link accepts today's service)", async () => {
    const t = setup({ at: new Date("2026-11-29T16:00:00.000Z") });
    expect((await t.remind()).status).toBe(200);
  });
});

describe("preview deployments", () => {
  it.each<Record<string, string>>([{ VERCEL_ENV: "preview" }, { PREVIEW_WRITES_DISABLED: "true" }])("%j never sends or records", async (extra) => {
    const t = setup({ env: { ...OPEN_AND_WA, ...extra } });
    expect(await t.remind()).toEqual({ status: 503, error: "channel_unavailable" });
    expect(t.store.calls).toEqual([]);
    expect(t.emails).toEqual([]);
  });
});

describe("already submitted (409)", () => {
  it("an open-link note for that team and Sunday", async () => {
    const t = setup();
    t.store.openLink.push({ id: "o1", org_id: "org-missio", service_date: SUNDAY, team_kind: "welcoming", submitter_name: "A", rating: 3, team_answers: {}, submitted_at: iso(NOW.getTime() - 1000) });
    expect(await t.remind()).toEqual({ status: 409, error: "already_submitted" });
    expect(t.findLeads).not.toHaveBeenCalled();
    expect(t.emails).toEqual([]);
    expect(t.store.reminders).toEqual([]);
  });

  it("another team's note doesn't count", async () => {
    const t = setup();
    t.store.openLink.push({ id: "o1", org_id: "org-missio", service_date: SUNDAY, team_kind: "worship", submitter_name: "A", rating: 3, team_answers: {}, submitted_at: iso(NOW.getTime() - 1000) });
    expect((await t.remind()).status).toBe(200);
  });

  it("a note for a different Sunday doesn't count", async () => {
    const t = setup();
    t.store.openLink.push({ id: "o1", org_id: "org-missio", service_date: "2026-11-22", team_kind: "welcoming", submitter_name: "A", rating: 3, team_answers: {}, submitted_at: "2026-11-23T08:00:00.000Z" });
    expect((await t.remind()).status).toBe(200);
  });
});

describe("cooldown (429): one reminder per team per Sunday every 6 hours", () => {
  const row = (team: string, at: number, channels: string[] = ["email"], date = SUNDAY) => ({
    id: `r-${team}-${at}`, org_id: "org-missio", service_date: date, team_kind: team, reminded_at: iso(at), channels,
  });

  it("a reminder 2 hours ago blocks, and nextAllowedAt is 6 hours after it", async () => {
    const t = setup();
    const last = NOW.getTime() - 2 * 3600_000;
    t.store.reminders.push(row("welcoming", last));
    expect(await t.remind()).toEqual({ status: 429, error: "cooldown", nextAllowedAt: iso(last + REMIND_COOLDOWN_MS) });
    expect(t.findLeads).not.toHaveBeenCalled();
    expect(t.emails).toEqual([]);
    expect(t.store.reminders).toHaveLength(1);
  });

  it("an unfinished claim (a send in flight) also blocks", async () => {
    const t = setup();
    t.store.reminders.push(row("welcoming", NOW.getTime() - 1000, []));
    expect((await t.remind()).status).toBe(429);
  });

  it("a reminder more than 6 hours ago does not", async () => {
    const t = setup();
    t.store.reminders.push(row("welcoming", NOW.getTime() - REMIND_COOLDOWN_MS - 1000));
    expect((await t.remind()).status).toBe(200);
    expect(t.store.reminders).toHaveLength(2); // an audit row per send
  });

  it("exactly 6 hours ago is allowed again", async () => {
    const t = setup();
    t.store.reminders.push(row("welcoming", NOW.getTime() - REMIND_COOLDOWN_MS));
    expect((await t.remind()).status).toBe(200);
  });

  it("is per team and per Sunday", async () => {
    const t = setup();
    t.store.reminders.push(row("worship", NOW.getTime() - 1000));
    t.store.reminders.push(row("welcoming", NOW.getTime() - 1000, ["email"], "2026-11-22"));
    expect((await t.remind()).status).toBe(200);
  });

  it("a second request right after a successful one is a 429 with the first one's nextAllowedAt", async () => {
    const t = setup();
    const first = await t.remind();
    expect(first.status).toBe(200);
    t.setNow(new Date(NOW.getTime() + 60_000));
    const second = await t.remind();
    expect(second).toEqual({ status: 429, error: "cooldown", nextAllowedAt: iso(NOW.getTime() + REMIND_COOLDOWN_MS) });
    expect(t.emails).toHaveLength(1);
  });

  it("two requests at the same moment: exactly one sends (claim, then check for an earlier claim)", async () => {
    const t = setup();
    const results = await Promise.all([t.remind(), t.remind()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 429]);
    expect(t.emails).toHaveLength(1);
    expect(t.store.reminders.filter((r) => r.channels.length > 0)).toHaveLength(1);
    expect(t.store.reminders).toHaveLength(1); // the loser's claim was removed
  });
});

describe("no lead (404 no_lead): sends nothing and records nothing", () => {
  it.each([
    ["no plan for that Sunday", { status: "no_plan" } as FindLeadsResult],
    ["no confirmed lead on that team", { status: "ok", leads: [] } as FindLeadsResult],
    ["a lead with no email and no Hub account", { status: "ok", leads: [{ firstName: "X", email: null, hubUserId: null }] } as FindLeadsResult],
  ])("%s", async (_label, leads) => {
    const t = setup({ leads, env: OPEN_AND_WA });
    expect(await t.remind()).toEqual({ status: 404, error: "no_lead" });
    expect(t.emails).toEqual([]);
    expect(t.notes).toEqual([]);
    expect(t.store.reminders).toEqual([]);
  });

  it("Planning Center unreachable is a 503 channel_unavailable (can't tell who the lead is)", async () => {
    const t = setup({ leads: { status: "unavailable" } });
    expect(await t.remind()).toEqual({ status: 503, error: "channel_unavailable" });
    expect(t.store.reminders).toEqual([]);
  });
});

describe("success", () => {
  it("emails the lead the open link for that Sunday, adds a Hub notification, and records reminded_at", async () => {
    const t = setup();
    const res = await t.remind();
    expect(res).toEqual({
      status: 200,
      body: {
        team: "welcoming",
        remindedAt: NOW.toISOString(),
        nextAllowedAt: iso(NOW.getTime() + REMIND_COOLDOWN_MS),
        channels: ["email", "notification"],
        skipped: [{ channel: "whatsapp", reason: "template_not_suitable" }],
      },
    });
    const link = "https://www.ffsahub.com/missio/sunday-feedback/open?sunday=2026-11-29&team=welcoming";
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]).toMatchObject({ to: "thandi@example.org" });
    expect(t.emails[0]!.text).toContain(link);
    expect(t.emails[0]!.text).toContain("Hi Thandi");
    expect(t.emails[0]!.text).toContain("Sunday 29 November");
    expect(t.notes).toEqual([{ userId: "user-1", title: expect.stringContaining("Ushers"), link }]);
    // reminded_at written, with the channels used (audit row).
    expect(t.store.reminders).toEqual([
      { id: expect.any(String), org_id: "org-missio", service_date: SUNDAY, team_kind: "welcoming", reminded_at: NOW.toISOString(), channels: ["email", "notification"] },
    ]);
  });

  it("the link carries the team key for every team, in the email text, the email href and the notification", async () => {
    for (const team of SUNDAY_FEEDBACK_TEAM_KINDS) {
      const t = setup();
      const res = await t.remind({ team });
      expect(res.status, team).toBe(200);
      const link = `https://www.ffsahub.com/missio/sunday-feedback/open?sunday=${SUNDAY}&team=${team}`;
      expect(t.emails[0]!.text).toContain(link);
      expect(t.emails[0]!.html).toContain(link.replace("&", "&amp;"));
      expect(t.notes[0]!.link).toBe(link);
    }
  });

  it("respects the deployment's site URL", async () => {
    const t = setup({ env: { ...OPEN, NEXT_PUBLIC_APP_URL: "https://hub.example.org/" } });
    await t.remind();
    expect(t.emails[0]!.text).toContain("https://hub.example.org/missio/sunday-feedback/open?sunday=2026-11-29&team=welcoming");
  });

  it("a lead with no Hub account gets email only, and the response says the notification was skipped", async () => {
    const t = setup({ leads: { status: "ok", leads: [{ ...LEAD, hubUserId: null }] } });
    const res = await t.remind();
    expect(res).toMatchObject({ status: 200, body: { channels: ["email"] } });
    expect((res as { body: { skipped: unknown[] } }).body.skipped).toContainEqual({ channel: "notification", reason: "no_hub_account" });
  });

  it("a failed email still counts when the notification goes out; both failing is channel_unavailable and the claim is undone", async () => {
    const partial = setup({ sendEmail: () => false });
    expect(await partial.remind()).toMatchObject({ status: 200, body: { channels: ["notification"] } });

    const none = setup({ sendEmail: () => false, notify: () => false });
    expect(await none.remind()).toEqual({ status: 503, error: "channel_unavailable" });
    expect(none.store.reminders).toEqual([]);
    // Nothing reached the lead, so a retry isn't locked out for 6 hours.
    none.setNow(new Date(NOW.getTime() + 1000));
    expect((await none.remind()).status).toBe(503);
  });

  it("a throwing channel is a failed channel, not a crash", async () => {
    const t = setup();
    t.deps.sendEmail = async () => {
      throw new Error("resend down");
    };
    expect(await t.remind()).toMatchObject({ status: 200, body: { channels: ["notification"] } });
  });

  it("a store failure is 500 server_error and sends nothing", async () => {
    const t = setup();
    t.store.insertReminder = async () => {
      throw new Error("relation missing_table");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await t.remind()).toEqual({ status: 500, error: "server_error" });
    expect(t.emails).toEqual([]);
  });

  it("no organisation is a 500 server_error", async () => {
    const t = setup({ store: memoryStore({ orgId: null }) });
    expect(await t.remind()).toEqual({ status: 500, error: "server_error" });
  });

  it("several confirmed leads on a team: every one gets the reminder (email and notification), and there is one audit row for the team", async () => {
    const t = setup({
      leads: {
        status: "ok",
        leads: [LEAD, { firstName: "Pieter", email: "pieter@example.org", hubUserId: "user-2" }, { firstName: "Ruth", email: null, hubUserId: "user-3" }],
      },
    });
    const res = await t.remind();
    expect(res).toMatchObject({ status: 200, body: { channels: ["email", "notification"] } });
    expect(t.emails.map((e) => e.to)).toEqual(["thandi@example.org", "pieter@example.org"]);
    expect(t.notes.map((n) => n.userId)).toEqual(["user-1", "user-2", "user-3"]);
    expect(t.emails.map((e) => e.text.split("\n")[0])).toEqual(["Hi Thandi,", "Hi Pieter,"]);
    expect(t.store.reminders).toHaveLength(1);
    expect(t.store.reminders[0]).toMatchObject({ team_kind: "welcoming", channels: ["email", "notification"] });
  });

  it("one lead failing doesn't stop the others", async () => {
    const t = setup({
      leads: { status: "ok", leads: [LEAD, { firstName: "Pieter", email: "pieter@example.org", hubUserId: null }] },
      sendEmail: (to) => to !== "thandi@example.org",
    });
    expect(await t.remind()).toMatchObject({ status: 200, body: { channels: ["email", "notification"] } });
    expect(t.emails.map((e) => e.to)).toEqual(["pieter@example.org"]);
    expect(t.notes).toHaveLength(1);
  });
});

describe("WhatsApp is never a Remind channel (its template promises a personal, one-time link)", () => {
  it.each([OPEN, OPEN_AND_WA, { ...OPEN_AND_WA, PCO_SUNDAYS_ENABLED: "true" }])("flags %j: email + notification only, whatsapp is listed as skipped with the reason", async (env) => {
    const t = setup({ env });
    const res = await t.remind();
    expect(res).toMatchObject({ status: 200, body: { channels: ["email", "notification"] } });
    expect((res as { body: { skipped: unknown[] } }).body.skipped).toContainEqual({ channel: "whatsapp", reason: "template_not_suitable" });
    expect(t.store.reminders[0]!.channels).not.toContain("whatsapp");
  });

  it("the dependencies have no way to send WhatsApp, and a lead with only a phone is no_lead", async () => {
    const t = setup({ env: OPEN_AND_WA, leads: { status: "ok", leads: [{ firstName: "W", email: null, hubUserId: null, e164: "+27821110009" } as RemindLead] } });
    expect(Object.keys(t.deps)).not.toContain("sender");
    expect(await t.remind()).toEqual({ status: 404, error: "no_lead" });
    expect(t.store.reminders).toEqual([]);
  });

  it("the shared-link message makes no personal, private or one-time promise", () => {
    const m = reminderMessage({ firstName: "Thandi", teamName: "Ushers", serviceDate: SUNDAY, link: "https://a.test/x" });
    for (const text of [m.text, m.html, m.subject, m.title]) expect(text).not.toMatch(/personal|private|just for you|works once|one[- ]time|fresh link|no longer works/i);
  });
});

describe("reminderMessage", () => {
  it("escapes the name in HTML and falls back to 'there'", () => {
    const m = reminderMessage({ firstName: "<b>x</b>", teamName: "Welcoming", serviceDate: SUNDAY, link: "https://a.test/?a=1&b=2" });
    expect(m.html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(m.html).toContain("a=1&amp;b=2");
    expect(reminderMessage({ firstName: null, teamName: "Welcoming", serviceDate: SUNDAY, link: "x" }).text).toContain("Hi there");
  });
});
