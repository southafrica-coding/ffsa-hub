import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
import { memoryStore, type MemoryStore } from "../testing/memory-store";
import { inboundPayload, TEST_PHONE_NUMBER_ID } from "../testing/payloads";
import { handleWebhook } from "../webhook";
import { botStatusLine, HANDOFF_DEFERRED, MAIN_MENU, ONRAMP_ASK_NAME_NEW, ONRAMP_ASK_NAME_SERVE, WELCOME } from "./copy";
import { processBotJob, type BotDeps } from "./engine";
import { decide } from "./flow";
import {
  JOIN_ABOUT_YOU,
  JOIN_AREA_QUESTION,
  JOIN_BAPTISM_INTEREST_QUESTION,
  JOIN_BAPTIZED_QUESTION,
  JOIN_CONSENT_QUESTION,
  JOIN_CONSENT_URL,
  JOIN_CONSENT_VERSION,
  JOIN_DECLINED,
  JOIN_HEARD_QUESTION,
  JOIN_HOUSE_QUESTION,
  JOIN_KNOWS_QUESTION,
  JOIN_KNOWS_WHO_QUESTION,
  JOIN_LIFE_QUESTION,
  JOIN_NAME_KEYWORD,
  JOIN_NAME_MENU,
  JOIN_OTHER_QUESTION,
  JOIN_PRAYER_QUESTION,
  JOIN_RETRY_CHOICE,
  JOIN_RETRY_TEXT,
  JOIN_VISIT_QUESTION,
  JOIN_AGE_QUESTION,
  joinClose,
  joinEmailAsk,
} from "./join-copy";
import { completeAnswers, joinQuestion, joinResponseRow, type JoinStep } from "./join-flow";
import { createLimiter } from "./limiter";
import { interactiveProblem } from "./messages";

// Fakes only: in-memory store, mocked Graph fetch. No Meta, no database,
// no real numbers. The sender is the fake +27820000001.

const CONFIG = { accessToken: "test-token-not-real", phoneNumberId: TEST_PHONE_NUMBER_ID, wabaId: "300000000000003" };
const START = Date.parse("2026-12-01T10:00:00Z");
const SENDER = "+27820000001";

type Sent = { to: string; type: string; text?: { body: string }; interactive?: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Tap = { id: string; title: string; kind?: "list" | "button" };

function harness(opts: { join?: boolean; onramp?: boolean } = {}) {
  const store: MemoryStore = memoryStore();
  let clock = START;
  let n = 0;
  const sent: Sent[] = [];
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)) as Sent);
    return new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${sent.length}` }] }), { status: 200 });
  });
  const issueJoinLink = vi.fn(async () => "https://example.test/serve/missio/join/fake");
  const deps: BotDeps = {
    store,
    config: CONFIG,
    limiter: createLimiter(2),
    notify: { loadTemplates: async () => ({ ok: true, templates: [] }), leadersFor: async () => [] },
    fetcher,
    now: () => new Date(clock),
    joinEnabled: opts.join ?? true,
    onrampEnabled: opts.onramp ?? false,
    issueJoinLink,
  };

  async function say(input: string | Tap) {
    n += 1;
    const at = START + n * 10_000;
    clock = Math.max(clock, at + 1_000);
    const wamid = `wamid.IN${n}`;
    const payload =
      typeof input === "string"
        ? inboundPayload({ wamid, text: input, at: new Date(at).toISOString(), name: "Sam Example" })
        : inboundPayload({ wamid, reply: { kind: input.kind ?? "list", id: input.id, title: input.title }, at: new Date(at).toISOString(), name: "Sam Example" });
    const outcome = await handleWebhook(payload, store, { phoneNumberId: TEST_PHONE_NUMBER_ID, now: new Date(clock) });
    const before = sent.length;
    const results = [];
    for (const job of outcome.jobs) results.push(await processBotJob(deps, job));
    return { results, replies: sent.slice(before) };
  }

  const openSession = () => store.sessions.find((s) => !s.closed_at) ?? null;
  return { store, deps, sent, say, issueJoinLink, openSession };
}

const bodyOf = (m: Sent): string => m.text?.body ?? m.interactive?.body?.text;
const rowIds = (m: Sent): string[] => (m.interactive?.action?.sections?.[0]?.rows ?? []).map((r: { id: string }) => r.id);
const rowTitles = (m: Sent): string[] => (m.interactive?.action?.sections?.[0]?.rows ?? []).map((r: { title: string }) => r.title);
const buttonIds = (m: Sent): string[] => (m.interactive?.action?.buttons ?? []).map((b: { reply: { id: string } }) => b.reply.id);
const buttonTitles = (m: Sent): string[] => (m.interactive?.action?.buttons ?? []).map((b: { reply: { title: string } }) => b.reply.title);

const NEW_ROW: Tap = { id: "new", title: "I’m new here" };
const HOUSE_ROW: Tap = { id: "house", title: "Find a house church" };
const btn = (id: string, title: string): Tap => ({ id, title, kind: "button" });
const row = (id: string, title: string): Tap => ({ id, title });

/** Every step with the "everything answered" branch. Returns the last say(). */
async function fullFlow(h: ReturnType<typeof harness>) {
  await h.say(NEW_ROW);
  await h.say("Thandi Example");
  await h.say("Thandi@Example.com");
  await h.say(row("join:visit:been_a_while", "First time in a while"));
  await h.say("Bult");
  await h.say(btn("join:house:yes", "Yes, please"));
  await h.say(btn("join:knows:yes", "Yes"));
  await h.say("Lerato, House 4");
  await h.say(row("join:age:25_34", "25–34"));
  await h.say(row("join:life:other", "Other"));
  await h.say("Nurse on shifts");
  await h.say(row("join:heard:other", "Other"));
  await h.say("A flyer");
  await h.say(btn("join:baptized:no", "No"));
  await h.say(btn("join:baptism_interest:maybe", "Maybe"));
  await h.say("Please pray for my new job");
  return h.say(btn("join:consent:agree", "I agree"));
}

describe("flag", () => {
  it("off: routing is unchanged (menu rows hand off, keywords don't open anything new)", async () => {
    const h = harness({ join: false });
    expect(bodyOf((await h.say(NEW_ROW)).replies[0])).toBe(HANDOFF_DEFERRED);

    const h2 = harness({ join: false });
    expect(bodyOf((await h2.say(HOUSE_ROW)).replies[0])).toBe(HANDOFF_DEFERRED);

    const h3 = harness({ join: false });
    expect(bodyOf((await h3.say("JOIN")).replies[0])).toBe(WELCOME);

    const h4 = harness({ join: false });
    // "new" is the menu row id, so today it hands off — still so.
    expect(bodyOf((await h4.say("NEW")).replies[0])).toBe(HANDOFF_DEFERRED);
    for (const x of [h, h2, h3, h4]) expect(x.store.connectResponses).toHaveLength(0);
  });

  it("off with SERVE_JOIN_ONRAMP_ENABLED on: “I’m new here” still opens the serve on-ramp, as today", async () => {
    const h = harness({ join: false, onramp: true });
    expect(bodyOf((await h.say(NEW_ROW)).replies[0])).toBe(ONRAMP_ASK_NAME_NEW);
    expect(h.openSession()).toMatchObject({ flow: "onramp", step: "name" });
  });

  it("decide() without joinEnabled matches today for every main row", () => {
    for (const r of MAIN_MENU) {
      const input = { session: null, inbound: { kind: "text" as const, text: null, replyId: r.id }, teams: [], name: null };
      expect(decide({ ...input, joinEnabled: false })).toEqual(decide(input));
    }
  });
});

describe("triggers (flag on)", () => {
  it("“I’m new here” opens the join talk-through, not the serve form, even with SERVE_JOIN_ONRAMP_ENABLED on", async () => {
    const h = harness({ join: true, onramp: true });
    const { replies } = await h.say(NEW_ROW);
    expect(replies.map(bodyOf)).toEqual([JOIN_NAME_MENU]);
    expect(h.openSession()).toMatchObject({ flow: "menu", step: "join_name" });
    await h.say("Thandi Example");
    expect(h.issueJoinLink).not.toHaveBeenCalled();
    expect(h.sent.map(bodyOf).join("\n")).not.toContain("/serve/missio/join");
    expect(h.openSession()?.step).toBe("join_email");
  });

  it("“I want to serve” keeps the serve on-ramp when it is on", async () => {
    const h = harness({ join: true, onramp: true });
    expect(bodyOf((await h.say(row("serve", "I want to serve"))).replies[0])).toBe(ONRAMP_ASK_NAME_SERVE);
    expect(h.openSession()).toMatchObject({ flow: "onramp" });
  });

  it("“Find a house church” opens the same talk-through", async () => {
    const h = harness();
    expect((await h.say(HOUSE_ROW)).replies.map(bodyOf)).toEqual([JOIN_NAME_MENU]);
  });

  it("the menu rows also work typed, and from the welcome list", async () => {
    const h = harness();
    await h.say("hello");
    expect(h.openSession()).toMatchObject({ flow: "menu", step: "main" });
    expect((await h.say("Find a house church")).replies.map(bodyOf)).toEqual([JOIN_NAME_MENU]);
  });

  it.each(["JOIN", "join", "House Church", "HOUSE CHURCH", "new", "NEW!"])("keyword %s opens with the Sunday wording", async (word) => {
    const h = harness();
    expect((await h.say(word)).replies.map(bodyOf)).toEqual([JOIN_NAME_KEYWORD]);
    expect(h.openSession()).toMatchObject({ flow: "menu", step: "join_name", data: { join: { origin: "keyword" } } });
  });

  it("keywords match the whole message only", async () => {
    const h = harness();
    expect(bodyOf((await h.say("I want to join a team")).replies[0])).toBe(WELCOME);
  });

  it("a keyword at the main menu or after a finished flow opens it", async () => {
    const h = harness();
    await h.say("hi");
    expect((await h.say("join")).replies.map(bodyOf)).toEqual([JOIN_NAME_KEYWORD]);
    const h2 = harness();
    await fullFlow(h2);
    expect(h2.openSession()).toMatchObject({ flow: "rest" });
    expect((await h2.say("NEW")).replies.map(bodyOf)).toEqual([JOIN_NAME_KEYWORD]);
  });

  it("a keyword mid-flow is an answer, not a restart", async () => {
    const h = harness();
    await h.say(NEW_ROW);
    await h.say("Sam Example");
    await h.say("skip");
    await h.say(row("join:visit:first_time", "First time at Missio"));
    const { replies } = await h.say("New");
    expect(replies.map(bodyOf)).toEqual([JOIN_HOUSE_QUESTION]);
    expect(h.openSession()?.data.join?.area).toBe("New");
  });
});

describe("full flow", () => {
  it("asks the form's questions in the form's order and writes one row on I agree", async () => {
    const h = harness();
    const asked: string[] = [];
    const record = async (input: string | Tap) => {
      const { replies } = await h.say(input);
      asked.push(...replies.map(bodyOf));
      return replies;
    };
    const opening = await record(NEW_ROW);
    expect(opening[0].type).toBe("text");
    await record("Thandi Example");
    const visit = await record("Thandi@Example.com");
    expect(visit[0].interactive?.type).toBe("list");
    expect(rowTitles(visit[0])).toEqual(["First time at Missio", "First time in a while", "I come regularly"]);
    await record(row("join:visit:been_a_while", "First time in a while"));
    const house = await record("Bult");
    expect(buttonTitles(house[0])).toEqual(["Yes, please", "Not right now"]);
    const knows = await record(btn("join:house:yes", "Yes, please"));
    expect(buttonTitles(knows[0])).toEqual(["Yes", "No", "Skip"]);
    await record(btn("join:knows:yes", "Yes"));
    const about = await record("Lerato, House 4");
    expect(about).toHaveLength(2);
    expect(rowTitles(about[1])).toEqual(["Under 18", "18–24", "25–34", "35–44", "45–54", "55–64", "65+"]);
    const life = await record(row("join:age:25_34", "25–34"));
    expect(rowTitles(life[0])).toEqual(["High School Student", "University Student", "Working Adult", "Retired", "Other"]);
    await record(row("join:life:other", "Other"));
    const heard = await record("Nurse on shifts");
    expect(rowTitles(heard[0])).toEqual(["Friend or Family", "Social Media", "Google search", "Walked past", "Other"]);
    await record(row("join:heard:other", "Other"));
    await record("A flyer");
    await record(btn("join:baptized:no", "No"));
    await record(btn("join:baptism_interest:maybe", "Maybe"));
    const consent = await record("Please pray for my new job");
    expect(buttonTitles(consent[0])).toEqual(["I agree", "No"]);
    expect(buttonIds(consent[0])).toEqual(["join:consent:agree", "join:consent:no"]);
    expect(h.store.connectResponses).toHaveLength(0); // nothing before consent
    await record(btn("join:consent:agree", "I agree"));

    expect(asked).toEqual([
      JOIN_NAME_MENU,
      joinEmailAsk("Thandi"),
      JOIN_VISIT_QUESTION,
      JOIN_AREA_QUESTION,
      JOIN_HOUSE_QUESTION,
      JOIN_KNOWS_QUESTION,
      JOIN_KNOWS_WHO_QUESTION,
      JOIN_ABOUT_YOU,
      JOIN_AGE_QUESTION,
      JOIN_LIFE_QUESTION,
      JOIN_OTHER_QUESTION,
      JOIN_HEARD_QUESTION,
      JOIN_OTHER_QUESTION,
      JOIN_BAPTIZED_QUESTION,
      JOIN_BAPTISM_INTEREST_QUESTION,
      JOIN_PRAYER_QUESTION,
      JOIN_CONSENT_QUESTION,
      joinClose("Thandi", true),
    ]);
    expect(asked.join("\n")).not.toMatch(/phone|number/i);

    expect(h.store.connectResponses).toHaveLength(1);
    const { id, ...written } = h.store.connectResponses[0];
    expect(id).toBeTruthy();
    expect(written).toEqual({
      org_id: "org-missio",
      source: "whatsapp",
      name: "Thandi Example",
      phone: SENDER,
      phone_e164: SENDER,
      email: "thandi@example.com",
      visit_type: "been_a_while",
      area: "Bult",
      campus: "potch",
      wants_house_church: true,
      knows_someone: true,
      knows_someone_names: "Lerato, House 4",
      age_range: "25_34",
      life_stage: "other",
      life_stage_other: "Nurse on shifts",
      heard_about: "other",
      heard_about_other: "A flyer",
      baptized: false,
      baptism_interest: "maybe",
      wants_prayer: true,
      prayer_request: "Please pray for my new job",
      data_consent_at: new Date(START + 17 * 10_000 + 1_000).toISOString(),
      consent_version: "missio-connect-2026-12",
      whatsapp_opt_in: true,
    });
    expect(h.store.followups).toEqual([expect.objectContaining({ connect_response_id: id, stage: "new", contact_id: null })]);
    expect(h.openSession()).toMatchObject({ flow: "rest" });
  });

  it("every message fits WhatsApp's limits and none was refused", async () => {
    const h = harness();
    await fullFlow(h);
    expect(h.sent).toHaveLength(18);
    const steps: JoinStep[] = ["name", "email", "visit", "area", "house", "knows", "knows_who", "age", "life", "life_other", "heard", "heard_other", "baptized", "baptism_interest", "prayer", "consent"];
    for (const step of steps) expect(interactiveProblem(joinQuestion(step)), step).toBeNull();
    expect(JOIN_CONSENT_QUESTION).toContain(JOIN_CONSENT_URL);
    expect(JOIN_CONSENT_QUESTION).toContain("reply STOP");
  });

  it("a second I agree after the close writes nothing more", async () => {
    const h = harness();
    await fullFlow(h);
    const { replies } = await h.say(btn("join:consent:agree", "I agree"));
    expect(replies).toHaveLength(0);
    expect(h.store.connectResponses).toHaveLength(1);
  });

  it("a write error sends nothing and leaves them at consent; I agree again writes once", async () => {
    const h = harness();
    h.store.joinInsertError = true;
    await expect(fullFlow(h)).rejects.toThrow(/join connect insert failed/);
    expect(h.store.connectResponses).toHaveLength(0);
    expect(h.openSession()?.step).toBe("join_consent");
    h.store.joinInsertError = false;
    const { replies } = await h.say(btn("join:consent:agree", "I agree"));
    expect(replies.map(bodyOf)).toEqual([joinClose("Thandi", true)]);
    expect(h.store.connectResponses).toHaveLength(1);
  });
});

describe("skips and short branches", () => {
  async function shortFlow(h: ReturnType<typeof harness>, knows: Tap) {
    await h.say("JOIN");
    await h.say("Sam");
    await h.say("SKIP");
    await h.say("I come regularly"); // typed row title
    await h.say("Ikageng");
    await h.say("not right now");
    const k = await h.say(knows);
    await h.say(row("join:age:18_24", "18–24"));
    await h.say(row("join:life:university", "University Student"));
    await h.say(row("join:heard:friend_family", "Friend or Family"));
    await h.say(btn("join:baptized:yes", "Yes"));
    await h.say("Skip");
    const close = await h.say(btn("join:consent:agree", "I agree"));
    return { k, close };
  }

  it("email SKIP, know-anyone Skip, prayer SKIP, baptised Yes: nulls and no follow-ups asked", async () => {
    const h = harness();
    const { k, close } = await shortFlow(h, btn("join:knows:skip", "Skip"));
    expect(k.replies.map(bodyOf)).toEqual([JOIN_ABOUT_YOU, JOIN_AGE_QUESTION]);
    expect(close.replies.map(bodyOf)).toEqual([joinClose("Sam", false)]);
    expect(h.sent.map(bodyOf)).not.toContain(JOIN_BAPTISM_INTEREST_QUESTION);
    expect(h.sent.map(bodyOf)).not.toContain(JOIN_KNOWS_WHO_QUESTION);
    expect(h.store.connectResponses[0]).toMatchObject({
      email: null,
      visit_type: "regular",
      wants_house_church: false,
      knows_someone: null,
      knows_someone_names: null,
      life_stage: "university",
      life_stage_other: null,
      heard_about: "friend_family",
      heard_about_other: null,
      baptized: true,
      baptism_interest: null,
      wants_prayer: false,
      prayer_request: null,
    });
  });

  it("know-anyone No writes false and skips Who?", async () => {
    const h = harness();
    await shortFlow(h, btn("join:knows:no", "No"));
    expect(h.store.connectResponses[0]).toMatchObject({ knows_someone: false, knows_someone_names: null });
  });

  it("baptised No → interest No is stored", async () => {
    const h = harness();
    await h.say(NEW_ROW);
    for (const step of ["Sam", "skip", "First time at Missio", "Potch", "Yes, please", "No", "65+", "Retired", "Walked past", "No", "No", "skip", "I agree"]) await h.say(step);
    expect(h.store.connectResponses[0]).toMatchObject({ age_range: "65_plus", life_stage: "retired", heard_about: "walked_past", baptized: false, baptism_interest: "no" });
  });

  it("completeAnswers nulls every pair the 471 checks reject", () => {
    const answers = completeAnswers({
      origin: "menu",
      name: "Sam",
      visitType: "regular",
      area: "Potch",
      wantsHouseChurch: false,
      knowsSomeone: false,
      knowsSomeoneNames: "stale",
      ageRange: "18_24",
      lifeStage: "working",
      lifeStageOther: "stale",
      heardAbout: "google",
      heardAboutOther: "stale",
      baptized: true,
      baptismInterest: "yes",
      wantsPrayer: false,
      prayerRequest: "stale",
    });
    expect(answers).not.toBeNull();
    const r = joinResponseRow(answers!, { orgId: "org-missio", phoneE164: SENDER, consentAt: "2026-12-01T10:00:00.000Z" });
    // 471: knows_someone_names IS NULL OR knows_someone IS TRUE
    expect(r.knows_someone_names === null || r.knows_someone === true).toBe(true);
    // life_stage_other IS NULL OR life_stage = 'other'
    expect(r.life_stage_other === null || r.life_stage === "other").toBe(true);
    // heard_about_other IS NULL OR heard_about = 'other'
    expect(r.heard_about_other === null || r.heard_about === "other").toBe(true);
    // baptism_interest IS NULL OR baptized IS FALSE
    expect(r.baptism_interest === null || r.baptized === false).toBe(true);
    expect(r.prayer_request).toBeNull();
    expect(r).toMatchObject({ source: "whatsapp", campus: "potch", consent_version: JOIN_CONSENT_VERSION, whatsapp_opt_in: true });
  });

  it("completeAnswers refuses a half-filled session (it restarts instead of writing)", () => {
    expect(completeAnswers({ origin: "menu", name: "Sam" })).toBeNull();
    expect(completeAnswers({ origin: "menu", name: "Sam", visitType: "regular", area: "x", wantsHouseChurch: true, ageRange: "18_24", lifeStage: "other", heardAbout: "google", baptized: true, wantsPrayer: false })).toBeNull();
  });
});

describe("retries", () => {
  it("an unknown choice resends the step with the gentle line", async () => {
    const h = harness();
    await h.say(NEW_ROW);
    await h.say("Sam");
    await h.say("skip");
    const { replies } = await h.say("maybe later");
    expect(bodyOf(replies[0])).toBe(`${JOIN_RETRY_CHOICE}\n\n${JOIN_VISIT_QUESTION}`);
    expect(rowIds(replies[0])).toEqual(["join:visit:first_time", "join:visit:been_a_while", "join:visit:regular"]);
    expect(h.openSession()).toMatchObject({ step: "join_visit", failures: 1 });
  });

  it("an empty or unusable text answer resends the question", async () => {
    const h = harness();
    await h.say(NEW_ROW);
    expect(bodyOf((await h.say("?")).replies[0])).toBe(`${JOIN_RETRY_TEXT} ${joinQuestion("name").body}`);
    await h.say("Sam");
    expect(bodyOf((await h.say("not an email")).replies[0])).toBe(`${JOIN_RETRY_TEXT} ${joinQuestion("email").body}`);
    await h.say("skip");
    await h.say("First time at Missio");
    // Area is required: SKIP is not an answer.
    expect(bodyOf((await h.say("skip")).replies[0])).toBe(`${JOIN_RETRY_TEXT} ${JOIN_AREA_QUESTION}`);
  });

  it("menu at any step goes back to the main menu, and a person-word hands off", async () => {
    const h = harness();
    await h.say(NEW_ROW);
    await h.say("Sam");
    expect(bodyOf((await h.say("menu")).replies[0])).toBe(WELCOME);
    expect(h.openSession()).toMatchObject({ flow: "menu", step: "main" });
    await h.say(NEW_ROW);
    await h.say("talk to a person");
    expect(h.store.threads[0].bot_mode).toBe("handed_off");
    expect(h.store.connectResponses).toHaveLength(0);
  });
});

describe("consent No and STOP", () => {
  it("No at consent writes nothing and says so", async () => {
    const h = harness();
    await h.say("JOIN");
    for (const step of ["Sam", "skip", "First time at Missio", "Potch", "Yes, please", "Skip", "18–24", "Working Adult", "Social Media", "Yes", "skip"]) await h.say(step);
    const { replies } = await h.say(btn("join:consent:no", "No"));
    expect(replies.map(bodyOf)).toEqual([JOIN_DECLINED]);
    expect(h.store.connectResponses).toHaveLength(0);
    expect(h.store.followups).toHaveLength(0);
    expect(h.openSession()).toBeNull();
    expect(h.store.sessions.at(-1)).toMatchObject({ closed_reason: "cancelled" });
    // "type menu" works afterwards.
    expect(bodyOf((await h.say("menu")).replies[0])).toBe(WELCOME);
  });

  it("STOP mid-flow ends it: nothing sent, nothing written, and the bot stays quiet", async () => {
    const h = harness();
    await h.say(NEW_ROW);
    await h.say("Sam");
    await h.say("skip");
    const before = h.sent.length;
    const stop = await h.say("STOP");
    expect(stop.replies).toHaveLength(0);
    expect(stop.results[0]?.outcome).toBe("opt_out");
    expect(h.openSession()).toBeNull();
    expect(h.store.sessions.at(-1)).toMatchObject({ closed_reason: "opted_out" });
    expect(h.store.threads[0].opted_out_at).toBeTruthy();
    const after = await h.say("First time at Missio");
    expect(after.replies).toHaveLength(0);
    expect(h.sent.length).toBe(before);
    expect(h.store.connectResponses).toHaveLength(0);
  });
});

describe("never a house", () => {
  it("no message names or suggests a house, and nothing is placed", async () => {
    const h = harness();
    await fullFlow(h);
    const all = h.sent.map((m) => [bodyOf(m), ...rowTitles(m), ...buttonTitles(m)].join(" ")).join("\n");
    expect(all).not.toMatch(/House \d|closest|Show another|leader know/i);
    expect(h.store.placements).toHaveLength(0);
    expect(h.store.houseChurchMembers).toHaveLength(0);
    expect(Object.keys(h.store.connectResponses[0])).not.toContain("preferred_house_id");
    expect(Object.keys(h.store.connectResponses[0])).not.toContain("matched_contact_id");
  });

  it("the store's join write only touches the connect card table", () => {
    const src = readFileSync(path.join(__dirname, "../supabase-store.ts"), "utf8");
    const body = src.slice(src.indexOf("async insertJoinResponse"), src.indexOf("async clearConnectWhatsAppOptIn"));
    expect(body).toMatch(/from\(CONNECT_RESPONSES\)\.insert\(toJoinInsert\(input\)\)/);
    expect(src).toMatch(/const CONNECT_RESPONSES = "connect_responses";/);
    expect(src).not.toMatch(/missio_placements|house_church_members|preferred_house_id/);
    expect(body).not.toMatch(/missio_followups/);
  });

  it("pastors see where the bot is", () => {
    expect(botStatusLine({ mode: "on", reason: null, flow: "menu", step: "join_area" })).toBe("Bot is asking which area they live in");
  });
});
