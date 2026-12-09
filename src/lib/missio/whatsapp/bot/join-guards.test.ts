import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
import { memoryStore, type MemoryStore } from "../testing/memory-store";
import { inboundPayload, TEST_PHONE_NUMBER_ID } from "../testing/payloads";
import { supabaseWhatsAppStore } from "../supabase-store";
import { handleWebhook } from "../webhook";
import { processBotJob, type BotDeps } from "./engine";
import { HANDOFF_HUMAN, MAIN_MENU, ONRAMP_ASK_NAME_NEW } from "./copy";
import { SESSION_IDLE_MS } from "./flow";
import { JOIN_CONSENT_VERSION, JOIN_DECLINED, JOIN_NAME_MENU, JOIN_RETRY_TEXT, JOIN_VISIT_QUESTION, joinClose, joinEmailAsk } from "./join-copy";
import { joinInputProblems, JoinRowInvalidError, toJoinInsert, type JoinResponseInput } from "./join-flow";
import { createLimiter } from "./limiter";

// Lead's 471-review items 1–5. Fakes only: no database, no Graph, fake numbers.

const SENDER = "+27820000001";
const OTHER = "+27820000002";
const START = Date.parse("2026-12-01T10:00:00Z");
const CONFIG = { accessToken: "test-token-not-real", phoneNumberId: TEST_PHONE_NUMBER_ID, wabaId: "300000000000003" };

const VALID: JoinResponseInput = {
  org_id: "org-missio",
  name: "Sam Example",
  phone: SENDER,
  email: null,
  visit_type: "first_time",
  area: "Potch",
  wants_house_church: true,
  knows_someone: null,
  knows_someone_names: null,
  age_range: "18_24",
  life_stage: "working",
  life_stage_other: null,
  heard_about: "google",
  heard_about_other: null,
  baptized: true,
  baptism_interest: null,
  wants_prayer: false,
  prayer_request: null,
  data_consent_at: "2026-12-01T10:00:00.000Z",
};

const INSERT_KEYS = [
  "age_range", "area", "baptism_interest", "baptized", "campus", "consent_version", "data_consent_at", "email",
  "heard_about", "heard_about_other", "knows_someone", "knows_someone_names", "life_stage", "life_stage_other",
  "name", "org_id", "phone", "prayer_request", "source", "visit_type", "wants_house_church", "wants_prayer", "whatsapp_opt_in",
].sort();

/** A Supabase-shaped fake that records every call. */
function fakeAdmin() {
  const calls: Array<{ table: string; op: string; payload?: unknown; eqs: Array<[string, unknown]> }> = [];
  const admin = {
    from(table: string) {
      const call = { table, op: "", payload: undefined as unknown, eqs: [] as Array<[string, unknown]> };
      const chain: Record<string, unknown> = {
        insert(payload: unknown) { call.op = "insert"; call.payload = payload; calls.push(call); return chain; },
        update(payload: unknown) { call.op = "update"; call.payload = payload; calls.push(call); return chain; },
        select() { return chain; },
        is(col: string, value: unknown) { call.eqs.push([`is:${col}`, value]); return chain; },
        like(col: string, value: unknown) { call.eqs.push([`like:${col}`, value]); return chain; },
        eq(col: string, value: unknown) { call.eqs.push([col, value]); return chain; },
        single: async () => ({ data: { id: "cr-1" }, error: null }),
        then(resolve: (v: unknown) => void) { resolve({ data: null, error: null }); },
      };
      return chain;
    },
  };
  return { admin, calls };
}

function harness() {
  const store: MemoryStore = memoryStore();
  let n = 0;
  let clock = START;
  const sent: unknown[] = [];
  const deps: BotDeps = {
    store,
    config: CONFIG,
    limiter: createLimiter(2),
    notify: { loadTemplates: async () => ({ ok: true, templates: [] }), leadersFor: async () => [] },
    fetcher: vi.fn(async (_u: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${sent.length}` }] }), { status: 200 });
    }),
    now: () => new Date(clock),
    joinEnabled: true,
    onrampEnabled: true,
    issueJoinLink: vi.fn(async () => "https://example.test/serve/missio/join/fake"),
  };
  async function say(input: string | { id: string; title: string; kind?: "list" | "button" }, from = "27820000001") {
    n += 1;
    const at = START + n * 10_000;
    clock = Math.max(clock, at + 1_000);
    const base = { wamid: `wamid.IN${n}`, at: new Date(at).toISOString(), name: "Sam Example" };
    const payload =
      typeof input === "string"
        ? inboundPayload({ ...base, text: input })
        : inboundPayload({ ...base, reply: { kind: input.kind ?? "list", id: input.id, title: input.title } });
    if (from !== "27820000001") {
      const msg = (payload as { entry: Array<{ changes: Array<{ value: { messages: Array<{ from: string }>; contacts: Array<{ wa_id: string }> } }> }> }).entry[0].changes[0].value;
      msg.messages[0].from = from;
      msg.contacts[0].wa_id = from;
    }
    const outcome = await handleWebhook(payload, store, { phoneNumberId: TEST_PHONE_NUMBER_ID, now: new Date(clock) });
    for (const job of outcome.jobs) await processBotJob(deps, job);
    return outcome;
  }
  return { store, deps, say, sent, clock: () => clock };
}

async function finish(h: ReturnType<typeof harness>) {
  await h.say({ id: "new", title: "I’m new here" });
  for (const answer of ["Sam Example", "skip", "First time at Missio", "Potch", "Yes, please", "Skip", "18–24", "Working Adult", "Google search", "Yes", "skip", "I agree"]) await h.say(answer);
}

describe("1. explicit field-by-field insert", () => {
  it("unknown keys, a source and consent values on the input never reach the insert", async () => {
    const { admin, calls } = fakeAdmin();
    const store = supabaseWhatsAppStore(admin);
    const tampered = {
      ...VALID,
      source: "qr",
      consent_version: "made-up",
      whatsapp_opt_in: false,
      campus: "jhb",
      preferred_house_id: "11111111-1111-4111-8111-111111111111",
      matched_contact_id: "22222222-2222-4222-8222-222222222222",
      notes: "x",
      rate_key_hash: "x",
    } as unknown as JoinResponseInput;
    await expect(store.insertJoinResponse(tampered)).resolves.toEqual({ id: "cr-1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ table: "connect_responses", op: "insert" });
    const payload = calls[0].payload as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(INSERT_KEYS);
    expect(payload).toMatchObject({ source: "whatsapp", consent_version: JOIN_CONSENT_VERSION, whatsapp_opt_in: true, campus: "potch" });
  });

  it("an invalid input is refused before any database call", async () => {
    const { admin, calls } = fakeAdmin();
    await expect(supabaseWhatsAppStore(admin).insertJoinResponse({ ...VALID, age_range: "99_plus" } as unknown as JoinResponseInput)).rejects.toBeInstanceOf(JoinRowInvalidError);
    expect(calls).toHaveLength(0);
  });
});

describe("2. consent fields are the server's", () => {
  it("data_consent_at is the server clock at I agree; version and opt-in are constants", async () => {
    const h = harness();
    await finish(h);
    expect(h.store.connectResponses).toHaveLength(1);
    expect(h.store.connectResponses[0]).toMatchObject({
      data_consent_at: new Date(h.clock()).toISOString(),
      consent_version: "missio-connect-2026-12",
      whatsapp_opt_in: true,
    });
  });

  it("toJoinInsert ignores consent values on the input", () => {
    const row = toJoinInsert({ ...VALID, consent_version: "typed", whatsapp_opt_in: false } as unknown as JoinResponseInput);
    expect(row.consent_version).toBe(JOIN_CONSENT_VERSION);
    expect(row.whatsapp_opt_in).toBe(true);
  });

  it("an unparseable consent time is refused", () => {
    expect(joinInputProblems({ ...VALID, data_consent_at: "yesterday" })).toEqual(["data_consent_at"]);
  });
});

describe("3. only the join path writes source whatsapp", () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const full = path.join(dir, f);
      return statSync(full).isDirectory() ? files(full) : full.endsWith(".ts") && !full.endsWith(".test.ts") ? [full] : [];
    });
  }
  it("one place sets it, and only connect_responses writes are in the store's join helpers", () => {
    const root = path.join(__dirname, "..");
    const setters = files(root).filter((f) => /source:\s*["']whatsapp["']/.test(readFileSync(f, "utf8")));
    expect(setters.map((f) => path.relative(root, f))).toEqual(["bot/join-flow.ts"]);
    const touching = files(root).filter((f) => /["']connect_responses["']/.test(readFileSync(f, "utf8")));
    expect(touching.map((f) => path.relative(root, f))).toEqual(["supabase-store.ts"]);
  });

  it("the store helper's input type has no source, and a caller's source is overwritten", () => {
    const row = toJoinInsert({ ...VALID, source: "manual" } as unknown as JoinResponseInput);
    expect(row.source).toBe("whatsapp");
  });
});

describe("4. §10 and 471 rules before the insert", () => {
  const cases: Array<[string, Partial<Record<keyof JoinResponseInput, unknown>>, string]> = [
    ["name missing", { name: "" }, "name"],
    ["name one letter", { name: "S" }, "name"],
    ["phone not E.164", { phone: "0820000001" }, "phone"],
    ["email malformed", { email: "nope" }, "email"],
    ["visit_type not an option", { visit_type: "sometimes" }, "visit_type"],
    ["area missing", { area: " " }, "area"],
    ["area null", { area: null }, "area"],
    ["wants_house_church not boolean", { wants_house_church: null }, "wants_house_church"],
    ["knows_someone not boolean", { knows_someone: "yes" }, "knows_someone"],
    ["names when knows_someone false", { knows_someone: false, knows_someone_names: "Lerato" }, "knows_someone_names"],
    ["names when knows_someone null", { knows_someone: null, knows_someone_names: "Lerato" }, "knows_someone_names"],
    ["no names when knows_someone true", { knows_someone: true, knows_someone_names: null }, "knows_someone_names"],
    ["age_range missing", { age_range: null }, "age_range"],
    ["age_range not an option", { age_range: "18-24" }, "age_range"],
    ["life_stage missing", { life_stage: null }, "life_stage"],
    ["life_stage not an option", { life_stage: "student" }, "life_stage"],
    ["life_stage_other without other", { life_stage: "working", life_stage_other: "x" }, "life_stage_other"],
    ["life_stage other without text", { life_stage: "other", life_stage_other: null }, "life_stage_other"],
    ["heard_about missing", { heard_about: null }, "heard_about"],
    ["heard_about not an option", { heard_about: "tv" }, "heard_about"],
    ["heard_about_other without other", { heard_about: "google", heard_about_other: "x" }, "heard_about_other"],
    ["heard_about other without text", { heard_about: "other", heard_about_other: null }, "heard_about_other"],
    ["baptized missing", { baptized: null }, "baptized"],
    ["baptism_interest when baptized", { baptized: true, baptism_interest: "yes" }, "baptism_interest"],
    ["no baptism_interest when not baptized", { baptized: false, baptism_interest: null }, "baptism_interest"],
    ["baptism_interest not an option", { baptized: false, baptism_interest: "perhaps" }, "baptism_interest"],
    ["wants_prayer missing", { wants_prayer: null }, "wants_prayer"],
    ["prayer text without wants_prayer", { wants_prayer: false, prayer_request: "x" }, "prayer_request"],
    ["wants_prayer without text", { wants_prayer: true, prayer_request: null }, "prayer_request"],
  ];

  it("a valid input passes", () => {
    expect(joinInputProblems(VALID)).toEqual([]);
    expect(joinInputProblems({ ...VALID, knows_someone: true, knows_someone_names: "Lerato", life_stage: "other", life_stage_other: "x", heard_about: "other", heard_about_other: "y", baptized: false, baptism_interest: "maybe", wants_prayer: true, prayer_request: "z", email: "sam@example.com" })).toEqual([]);
  });

  it.each(cases)("%s is refused", (_label, change, rule) => {
    const input = { ...VALID, ...change } as JoinResponseInput;
    expect(joinInputProblems(input)).toContain(rule);
    expect(() => toJoinInsert(input)).toThrow(JoinRowInvalidError);
  });

  it("471 (11f39b50): *_other is refused when the parent is NULL", () => {
    expect(joinInputProblems({ ...VALID, life_stage: null, life_stage_other: "x" } as unknown as JoinResponseInput)).toEqual(
      expect.arrayContaining(["life_stage", "life_stage_other"])
    );
    expect(joinInputProblems({ ...VALID, heard_about: null, heard_about_other: "x" } as unknown as JoinResponseInput)).toEqual(
      expect.arrayContaining(["heard_about", "heard_about_other"])
    );
  });

  it("the flow never sends *_other with a non-other (or NULL) parent", async () => {
    const h = harness();
    await finish(h);
    const row = h.store.connectResponses[0];
    expect(row.life_stage).toBe("working");
    expect(row.life_stage_other).toBeNull();
    expect(row.heard_about).toBe("google");
    expect(row.heard_about_other).toBeNull();
  });

  it("the problem list carries rule names only, never what they typed", () => {
    const problems = joinInputProblems({ ...VALID, name: "", area: "", email: "secret-but-bad" });
    expect(problems.join(" ")).not.toMatch(/secret/);
  });

  it("an invalid session at I agree restarts instead of writing", async () => {
    const h = harness();
    await h.say("hi");
    const thread = h.store.threads[0];
    await h.store.saveSession({
      orgId: thread.org_id,
      threadId: thread.id,
      flow: "menu",
      step: "join_consent",
      failures: 0,
      wamid: null,
      data: {
        join: {
          origin: "menu",
          name: "Sam Example",
          email: null,
          visitType: "regular",
          area: "Potch",
          wantsHouseChurch: true,
          knowsSomeone: null,
          ageRange: "99_plus" as never,
          lifeStage: "working",
          heardAbout: "google",
          baptized: true,
          wantsPrayer: false,
        },
      },
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await h.say({ id: "join:consent:agree", title: "I agree", kind: "button" });
    expect(h.store.connectResponses).toHaveLength(0);
    expect(h.store.sessions.find((s) => !s.closed_at)).toMatchObject({ step: "join_name" });
    expect((h.sent.at(-1) as { text?: { body: string } }).text?.body).toBe(JOIN_NAME_MENU);
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/Sam|\+27/);
    errors.mockRestore();
  });
});

describe("5. STOP clears whatsapp_opt_in", () => {
  it("clears every opted-in card for that number (service role), not others", async () => {
    const h = harness();
    await finish(h);
    expect(h.store.connectResponses[0].whatsapp_opt_in).toBe(true);
    // A web card for the same number, and one for someone else.
    h.store.connectResponses.push({ ...h.store.connectResponses[0], id: "cr-web", source: "qr", whatsapp_opt_in: true });
    h.store.connectResponses.push({ ...h.store.connectResponses[0], id: "cr-other", phone: OTHER, phone_e164: OTHER, whatsapp_opt_in: true });
    await h.say("STOP");
    expect(h.store.threads[0].opted_out_at).toBeTruthy();
    expect(h.store.connectResponses.map((c) => [c.id === "cr-other" ? "other" : "mine", c.whatsapp_opt_in])).toEqual([
      ["mine", false],
      ["mine", false],
      ["other", true],
    ]);
    expect(h.store.optInClears).toEqual([{ orgId: "org-missio", e164: SENDER }]);
  });

  it("STOP mid-flow before any row exists: no error, nothing written", async () => {
    const h = harness();
    await h.say({ id: "new", title: "I’m new here" });
    await h.say("Sam Example");
    await expect(h.say("stop")).resolves.toMatchObject({ inbound: 1 });
    expect(h.store.optInClears).toHaveLength(1);
    expect(h.store.connectResponses).toHaveLength(0);
    expect(h.store.sessions.at(-1)).toMatchObject({ closed_reason: "opted_out" });
  });

  it("a failed clear never breaks the opt-out, and the log has no number", async () => {
    const h = harness();
    h.store.clearOptInError = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(h.say("STOP")).resolves.toMatchObject({ inbound: 1 });
    expect(h.store.threads[0].opted_out_at).toBeTruthy();
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/\+?27820000001/);
    errors.mockRestore();
  });

  it("other words, and a tapped “No”, don't clear anything", async () => {
    const h = harness();
    await h.say("hello");
    await h.say({ id: "join:consent:no", title: "No", kind: "button" });
    expect(h.store.optInClears).toHaveLength(0);
  });

  it("the Supabase update only flips opted-in rows for this org and number", async () => {
    const { admin, calls } = fakeAdmin();
    await supabaseWhatsAppStore(admin).clearConnectWhatsAppOptIn!("org-missio", SENDER);
    expect(calls).toEqual([
      {
        table: "connect_responses",
        op: "update",
        payload: { whatsapp_opt_in: false },
        eqs: [
          ["org_id", "org-missio"],
          ["phone_e164", SENDER],
          ["whatsapp_opt_in", true],
        ],
      },
    ]);
  });
});

type Msg = { text?: { body: string }; interactive?: { body?: { text: string }; action?: { sections?: Array<{ rows: Array<{ id: string }> }> } } };
const lastBody = (h: ReturnType<typeof harness>) => {
  const m = h.sent.at(-1) as Msg;
  return m.text?.body ?? m.interactive?.body?.text;
};
const JOIN_KEYS = ["name", "email", "visitType", "area", "wantsHouseChurch", "knowsSomeone", "ageRange", "lifeStage", "heardAbout", "baptized", "wantsPrayer", "prayerRequest"];

/** Answer up to the consent step (every sensitive field filled). */
async function toConsent(h: ReturnType<typeof harness>) {
  await h.say({ id: "new", title: "I’m new here" });
  for (const a of ["Sam Example", "sam@example.com", "First time at Missio", "Potch", "Yes, please", "Yes", "Lerato", "18–24", "Other", "Nurse", "Other", "Flyer", "No", "Maybe", "Please pray for my mother"]) await h.say(a);
  const open = h.store.sessions.find((x) => !x.closed_at)!;
  expect(open.step).toBe("join_consent");
  for (const k of JOIN_KEYS) expect(open.data.join, k).toHaveProperty(k);
}

function lastSession(h: ReturnType<typeof harness>) {
  return h.store.sessions.at(-1)!;
}

describe("B2. a closed join session keeps no answers", () => {
  it("consent No: no card, answers wiped, and the copy says exactly that", async () => {
    const h = harness();
    await toConsent(h);
    await h.say({ id: "join:consent:no", title: "No", kind: "button" });
    expect(lastBody(h)).toBe(JOIN_DECLINED);
    expect(JOIN_DECLINED).not.toMatch(/won’t save this/);
    expect(JOIN_DECLINED).toMatch(/haven’t added your answers to our records/);
    expect(JOIN_DECLINED).toMatch(/cleared them/);
    expect(JOIN_DECLINED).toMatch(/pastors can still see this chat/);
    expect(h.store.connectResponses).toHaveLength(0);
    expect(h.store.followups).toHaveLength(0);
    expect(lastSession(h)).toMatchObject({ closed_reason: "cancelled", flow: "menu", step: "join_consent", data: {} });
    expect(JSON.stringify(h.store.sessions)).not.toMatch(/Sam|sam@example|mother|Lerato|Nurse|Flyer|Potch/);
  });

  it("STOP: answers wiped", async () => {
    const h = harness();
    await toConsent(h);
    await h.say("STOP");
    expect(lastSession(h)).toMatchObject({ closed_reason: "opted_out", data: {} });
    expect(JSON.stringify(h.store.sessions)).not.toMatch(/mother|sam@example/);
  });

  it("idle timeout: the expired session is wiped before the welcome", async () => {
    const h = harness();
    await toConsent(h);
    // The memory store stamps updated_at with the real clock; age it past the idle limit.
    const open = h.store.sessions.find((x) => !x.closed_at)!;
    open.updated_at = new Date(h.clock() - SESSION_IDLE_MS - 60_000).toISOString();
    await h.say("hello again");
    const expired = h.store.sessions.find((x) => x.closed_reason === "expired")!;
    expect(expired).toMatchObject({ step: "join_consent", data: {} });
    expect(JSON.stringify(h.store.sessions)).not.toMatch(/mother|sam@example/);
  });

  it("talk to a person (hand-off): answers wiped", async () => {
    const h = harness();
    await toConsent(h);
    await h.say("talk to a person");
    expect(lastBody(h)).toBe(HANDOFF_HUMAN);
    expect(lastSession(h)).toMatchObject({ closed_reason: "handed_off", data: {} });
  });

  it("a pastor pausing or taking the chat (closeSession from the inbox): answers wiped", async () => {
    const h = harness();
    await toConsent(h);
    await h.store.closeSession(h.store.threads[0].id, "paused");
    expect(lastSession(h)).toMatchObject({ closed_reason: "paused", data: {} });
  });

  it("menu or a tap on another menu row replaces the answers (the session isn't kept with them)", async () => {
    const h = harness();
    await toConsent(h);
    await h.say("menu");
    expect(JSON.stringify(h.store.sessions)).not.toMatch(/mother|sam@example/);
    const h2 = harness();
    await toConsent(h2);
    await h2.say({ id: "serve", title: "I want to serve" });
    expect(JSON.stringify(h2.store.sessions)).not.toMatch(/mother|sam@example/);
  });

  it("I agree: the card is written and the resting session keeps nothing", async () => {
    const h = harness();
    await toConsent(h);
    await h.say({ id: "join:consent:agree", title: "I agree", kind: "button" });
    expect(h.store.connectResponses).toHaveLength(1);
    expect(h.store.sessions.find((x) => !x.closed_at)).toMatchObject({ flow: "rest", data: {} });
  });

  it("a non-join session's data is left alone on close", async () => {
    const h = harness();
    await h.say({ id: "serve", title: "I want to serve" });
    const thread = h.store.threads[0];
    await h.store.saveSession({ orgId: thread.org_id, threadId: thread.id, flow: "serve", step: "teams", data: { page: 1 }, failures: 0, wamid: null });
    await h.store.closeSession(thread.id, "cancelled");
    expect(lastSession(h).data).toEqual({ page: 1 });
  });

  it("the Supabase close wipes data only on join_* rows, then closes the rest", async () => {
    const { admin, calls } = fakeAdmin();
    await supabaseWhatsAppStore(admin).closeSession("thread-1", "opted_out");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ table: "missio_whatsapp_bot_sessions", op: "update", payload: { closed_reason: "opted_out", data: {} } });
    expect(calls[0].eqs).toEqual([["thread_id", "thread-1"], ["is:closed_at", null], ["like:step", "join_%"]]);
    expect(calls[1].payload).not.toHaveProperty("data");
  });
});

describe("nit: a person after two misses", () => {
  it("the second bad reply at one step puts “Talk to a person” first", async () => {
    const h = harness();
    await h.say({ id: "new", title: "I’m new here" });
    await h.say("Sam");
    await h.say("skip");
    await h.say("dunno");
    const first = h.sent.at(-1) as Msg;
    expect(first.interactive?.action?.sections?.[0]?.rows[0]?.id).toBe("join:visit:first_time");
    await h.say("still dunno");
    const second = h.sent.at(-1) as Msg;
    expect(second.interactive?.body?.text).toContain(JOIN_VISIT_QUESTION);
    expect(second.interactive?.action?.sections?.[0]?.rows.map((r) => r.id)).toEqual(["human", "join:visit:first_time", "join:visit:been_a_while", "join:visit:regular"]);
    await h.say({ id: "human", title: "Talk to a person" });
    expect(lastBody(h)).toBe(HANDOFF_HUMAN);
    expect(h.store.threads[0].bot_mode).toBe("handed_off");
    expect(lastSession(h).data).toEqual({});
  });

  it("text steps get a person button on the second miss, and typing the answer still works", async () => {
    const h = harness();
    await h.say({ id: "new", title: "I’m new here" });
    await h.say("?");
    expect(lastBody(h)).toMatch(new RegExp(`^${JOIN_RETRY_TEXT}`));
    await h.say("!");
    const m = h.sent.at(-1) as { interactive?: { action?: { buttons?: Array<{ reply: { id: string } }> } } };
    expect(m.interactive?.action?.buttons?.map((b) => b.reply.id)).toEqual(["human"]);
    await h.say("Sam Example");
    expect(lastBody(h)).toBe(joinEmailAsk("Sam"));
  });

  it("a menu title typed as a name is not taken as the name", async () => {
    const h = harness();
    await h.say({ id: "new", title: "I’m new here" });
    await h.say("Weekly feedback");
    expect(lastBody(h)).toMatch(new RegExp(`^${JOIN_RETRY_TEXT}`));
    expect(MAIN_MENU.map((r) => r.title)).toContain("Weekly feedback");
  });
});

describe("nit: one card even if the session save fails after the insert", () => {
  it("a retry of I agree does not write a second card", async () => {
    const h = harness();
    await toConsent(h);
    h.store.failNextSaveSession = true;
    await expect(h.say({ id: "join:consent:agree", title: "I agree", kind: "button" })).rejects.toThrow(/session update failed/);
    expect(h.store.connectResponses).toHaveLength(1);
    expect(h.store.sessions.find((x) => !x.closed_at)?.step).toBe("join_consent");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await h.say({ id: "join:consent:agree", title: "I agree", kind: "button" });
    errors.mockRestore();
    expect(h.store.connectResponses).toHaveLength(1);
    expect(h.store.followups).toHaveLength(1);
    expect(lastBody(h)).toBe(joinClose("Sam", true));
  });

  it("a second, new talk-through later still writes its own card", async () => {
    const h = harness();
    await finish(h);
    await h.say("JOIN");
    for (const answer of ["Sam Example", "skip", "I come regularly", "Potch", "Not right now", "No", "25–34", "Retired", "Walked past", "Yes", "skip", "I agree"]) await h.say(answer);
    expect(h.store.connectResponses).toHaveLength(2);
  });

  it("the Supabase lookup is this org, this number, source whatsapp, since the talk-through began", async () => {
    const { admin, calls } = fakeAdmin();
    const chainCalls: Array<[string, unknown]> = [];
    const spyAdmin = {
      from(table: string) {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: (c: string, v: unknown) => (chainCalls.push([c, v]), chain),
          gte: (c: string, v: unknown) => (chainCalls.push([`gte:${c}`, v]), chain),
          limit: async () => ({ data: [{ id: "cr-1" }], error: null }),
        };
        expect(table).toBe("connect_responses");
        return chain;
      },
    };
    void admin;
    void calls;
    await expect(supabaseWhatsAppStore(spyAdmin).joinResponseSince("org-missio", SENDER, "2026-12-01T10:00:00.000Z")).resolves.toBe(true);
    expect(chainCalls).toEqual([["org_id", "org-missio"], ["phone_e164", SENDER], ["source", "whatsapp"], ["gte:data_consent_at", "2026-12-01T10:00:00.000Z"]]);
  });
});

describe("nit: an old serve on-ramp “I’m new” session when the flag flips on", () => {
  async function legacy(h: ReturnType<typeof harness>, step: "name" | "sent") {
    await h.say("hello");
    const thread = h.store.threads[0];
    await h.store.saveSession({
      orgId: thread.org_id,
      threadId: thread.id,
      flow: "onramp",
      step,
      data: step === "name" ? { onrampKind: "new" } : { onrampKind: "new", onrampName: "Sam Example" },
      failures: 0,
      wamid: null,
    });
  }

  it("at the name step, the typed name carries into the join talk-through (no serve link)", async () => {
    const h = harness();
    await legacy(h, "name");
    expect(ONRAMP_ASK_NAME_NEW).toBe("Welcome. What’s your name?");
    await h.say("Sam Example");
    expect(lastBody(h)).toBe(joinEmailAsk("Sam"));
    expect(h.store.sessions.find((x) => !x.closed_at)).toMatchObject({ flow: "menu", step: "join_email" });
    expect(h.deps.issueJoinLink).not.toHaveBeenCalled();
  });

  it("typing “I’m new here” there opens the talk-through instead of becoming the name", async () => {
    const h = harness();
    await legacy(h, "name");
    await h.say("I’m new here");
    expect(lastBody(h)).toBe(JOIN_NAME_MENU);
    expect(h.deps.issueJoinLink).not.toHaveBeenCalled();
  });

  it("after the link was sent, the next message restarts the talk-through cleanly", async () => {
    const h = harness();
    await legacy(h, "sent");
    await h.say("thanks");
    expect(lastBody(h)).toBe(JOIN_NAME_MENU);
    expect(h.store.sessions.find((x) => !x.closed_at)).toMatchObject({ flow: "menu", step: "join_name" });
    expect(h.deps.issueJoinLink).not.toHaveBeenCalled();
  });

  it("an on-ramp “I want to serve” session is untouched", async () => {
    const h = harness();
    await h.say({ id: "serve", title: "I want to serve" });
    await h.say("Sam Example");
    expect(h.deps.issueJoinLink).toHaveBeenCalledTimes(1);
  });
});
