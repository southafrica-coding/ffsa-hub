import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { REMIND_COOLDOWN_MS } from "./entries";
import { remindTeam, reminderMessage, type FindLeadsResult, type RemindDeps, type RemindLead } from "./remind";
import { memoryStore, type MemoryStore } from "./testing/memory-store";
import { senderFake } from "./testing/sender-fake";

const NOW = new Date("2026-11-30T06:00:00.000Z"); // Mon 08:00 SAST, the day after the Sunday
const SUNDAY = "2026-11-29";
const OPEN = { MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: "true" };
const OPEN_AND_WA = { ...OPEN, MISSIO_SUNDAY_FEEDBACK_ENABLED: "true" };
const LEAD: RemindLead = { firstName: "Thandi", email: "thandi@example.org", e164: "+27821110001", hubUserId: "user-1" };

/** Everything is a mock: no email, notification, WhatsApp, PCO or database call can leave the test. */
function setup(
  opts: {
    env?: Record<string, string>;
    leads?: FindLeadsResult;
    sender?: Parameters<typeof senderFake>[0] | null;
    store?: MemoryStore;
    sendEmail?: (to: string) => boolean;
    notify?: (userId: string) => boolean;
    at?: Date;
  } = {},
) {
  const store = opts.store ?? memoryStore();
  const wa = senderFake(opts.sender ?? undefined);
  let clock = opts.at ?? NOW;
  const emails: Array<{ to: string; subject: string; text: string }> = [];
  const notes: Array<{ userId: string; title: string; link: string }> = [];
  const findLeads = vi.fn(async () => opts.leads ?? ({ status: "ok", leads: [LEAD] } as FindLeadsResult));
  const deps: RemindDeps = {
    store,
    findLeads,
    async sendEmail(to, message) {
      if (opts.sendEmail && !opts.sendEmail(to)) return false;
      emails.push({ to, subject: message.subject, text: message.text });
      return true;
    },
    async notify(userId, message) {
      if (opts.notify && !opts.notify(userId)) return false;
      notes.push({ userId, title: message.title, link: message.link });
      return true;
    },
    sender: opts.sender === null ? null : wa.sender,
    env: opts.env ?? OPEN,
    now: () => clock,
  };
  const remind = (input: Partial<Parameters<typeof remindTeam>[1]> = {}) =>
    remindTeam(deps, { serviceDate: SUNDAY, team: "welcoming", actorId: "pastor-1", ...input });
  return { store, wa, deps, emails, notes, findLeads, remind, setNow: (d: Date) => void (clock = d) };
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
    expect(t.wa.prepared).toEqual([]);
    expect(t.wa.sends).toEqual([]);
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
    ["a lead with no email, no Hub account and no phone", { status: "ok", leads: [{ firstName: "X", email: null, e164: null, hubUserId: null }] } as FindLeadsResult],
  ])("%s", async (_label, leads) => {
    const t = setup({ leads, env: OPEN_AND_WA });
    expect(await t.remind()).toEqual({ status: 404, error: "no_lead" });
    expect(t.emails).toEqual([]);
    expect(t.notes).toEqual([]);
    expect(t.wa.sends).toEqual([]);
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
        skipped: [{ channel: "whatsapp", reason: "not_enabled" }],
      },
    });
    const link = "https://www.ffsahub.com/missio/sunday-feedback/open?sunday=2026-11-29";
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

  it("respects the deployment's site URL", async () => {
    const t = setup({ env: { ...OPEN, NEXT_PUBLIC_APP_URL: "https://hub.example.org/" } });
    await t.remind();
    expect(t.emails[0]!.text).toContain("https://hub.example.org/missio/sunday-feedback/open?sunday=2026-11-29");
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
    expect(t.wa.sends).toEqual([]);
  });

  it("no organisation is a 500 server_error", async () => {
    const t = setup({ store: memoryStore({ orgId: null }) });
    expect(await t.remind()).toEqual({ status: 500, error: "server_error" });
  });

  it("several leads on a team: each gets the reminder, one audit row for the team", async () => {
    const t = setup({ leads: { status: "ok", leads: [LEAD, { firstName: "Pieter", email: "pieter@example.org", e164: null, hubUserId: null }] } });
    const res = await t.remind();
    expect(res).toMatchObject({ status: 200, body: { channels: ["email", "notification"] } });
    expect(t.emails.map((e) => e.to)).toEqual(["thandi@example.org", "pieter@example.org"]);
    expect(t.store.reminders).toHaveLength(1);
  });
});

describe("WhatsApp: only when MISSIO_SUNDAY_FEEDBACK_ENABLED is 'true' AND the reminder template is approved", () => {
  it("both → WhatsApp goes out, with the open link", async () => {
    const t = setup({ env: OPEN_AND_WA });
    const res = await t.remind();
    expect(res).toMatchObject({ status: 200, body: { channels: ["email", "notification", "whatsapp"], skipped: [] } });
    expect(t.wa.prepared).toEqual(["remind"]);
    expect(t.wa.sends).toEqual([
      {
        kind: "remind",
        to: "+27821110001",
        message: { firstName: "Thandi", teamName: "Ushers", dateLabel: "Sunday 29 November", link: "https://www.ffsahub.com/missio/sunday-feedback/open?sunday=2026-11-29" },
      },
    ]);
  });

  it("flag off → the template isn't even looked up, nothing is sent, and the response says so", async () => {
    const t = setup({ env: OPEN });
    const res = await t.remind();
    expect(t.wa.prepared).toEqual([]);
    expect(t.wa.sends).toEqual([]);
    expect(res).toMatchObject({ status: 200, body: { channels: ["email", "notification"] } });
    expect((res as { body: { skipped: unknown[] } }).body.skipped).toEqual([{ channel: "whatsapp", reason: "not_enabled" }]);
  });

  it.each(["1", "TRUE", "false"])("flag %j is off", async (value) => {
    const t = setup({ env: { ...OPEN, MISSIO_SUNDAY_FEEDBACK_ENABLED: value } });
    await t.remind();
    expect(t.wa.prepared).toEqual([]);
    expect(t.wa.sends).toEqual([]);
  });

  it("template not approved → skipped (template_unavailable), the other channels still go", async () => {
    const t = setup({ env: OPEN_AND_WA, sender: { ready: "template_unavailable" } });
    const res = await t.remind();
    expect(t.wa.sends).toEqual([]);
    expect(res).toMatchObject({ status: 200, body: { channels: ["email", "notification"], skipped: [{ channel: "whatsapp", reason: "template_unavailable" }] } });
  });

  it("WhatsApp not configured → skipped (not_configured); no sender at all too", async () => {
    const a = setup({ env: OPEN_AND_WA, sender: { ready: false } });
    expect(await a.remind()).toMatchObject({ body: { skipped: [{ channel: "whatsapp", reason: "not_configured" }] } });
    const b = setup({ env: OPEN_AND_WA, sender: null });
    expect(await b.remind()).toMatchObject({ body: { skipped: [{ channel: "whatsapp", reason: "not_configured" }] } });
  });

  it("opted out, opt-out unknown, or no phone → skipped, not sent", async () => {
    const out = setup({ env: OPEN_AND_WA, sender: { optedOut: ["+27821110001"] } });
    expect(await out.remind()).toMatchObject({ body: { skipped: [{ channel: "whatsapp", reason: "opted_out" }] } });
    const unknown = setup({ env: OPEN_AND_WA, sender: { unknown: ["+27821110001"] } });
    expect(await unknown.remind()).toMatchObject({ body: { skipped: [{ channel: "whatsapp", reason: "opt_out_unknown" }] } });
    const noPhone = setup({ env: OPEN_AND_WA, leads: { status: "ok", leads: [{ ...LEAD, e164: null }] } });
    expect(await noPhone.remind()).toMatchObject({ body: { skipped: [{ channel: "whatsapp", reason: "no_phone" }] } });
    for (const t of [out, unknown, noPhone]) expect(t.wa.sends).toEqual([]);
  });

  it("a failed WhatsApp send is skipped (send_failed)", async () => {
    const t = setup({ env: OPEN_AND_WA });
    t.wa.failFor(["+27821110001"]);
    expect(await t.remind()).toMatchObject({ body: { channels: ["email", "notification"], skipped: [{ channel: "whatsapp", reason: "send_failed" }] } });
  });

  it("a lead reachable only by WhatsApp, with WhatsApp off → 503 channel_unavailable, no claim left", async () => {
    const t = setup({ env: OPEN, leads: { status: "ok", leads: [{ firstName: "W", email: null, e164: "+27821110009", hubUserId: null }] } });
    expect(await t.remind()).toEqual({ status: 503, error: "channel_unavailable" });
    expect(t.store.reminders).toEqual([]);
    expect(t.wa.sends).toEqual([]);
  });

  it("a lead reachable only by WhatsApp, with WhatsApp on → sends and records it", async () => {
    const t = setup({ env: OPEN_AND_WA, leads: { status: "ok", leads: [{ firstName: "W", email: null, e164: "+27821110009", hubUserId: null }] } });
    expect(await t.remind()).toMatchObject({ status: 200, body: { channels: ["whatsapp"] } });
    expect(t.store.reminders[0]!.channels).toEqual(["whatsapp"]);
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
