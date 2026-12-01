// ────────────────────────────────────────────────────────────
// Missio WhatsApp join talk-through — what to answer (pure)
// ────────────────────────────────────────────────────────────
// Client-safe and pure, like flow.ts. Only reached when
// the join flag is on (flow.ts checks input.joinEnabled).
//
// Entry: “I’m new here” / “Find a house church” (menu opening) or the
// keywords JOIN / HOUSE CHURCH / NEW (Sunday opening). Then the same
// questions in the same order as /connect/missio. Phone is never asked:
// the sender's WhatsApp number is the phone.
//
// Nothing is written until they tap “I agree” at consent; then the engine
// writes one connect card row (source whatsapp). The follow-up at
// stage new is opened by migration 332's attach trigger, as for the web
// card. “No” writes nothing. No step names, suggests or confirms a house,
// and nothing here writes a house membership or a placement.
//
// The session is stored as flow "menu" with step "join_*": the session
// table's flow check (397 / 426) has no "join" value and this PR adds no
// migration.

import {
  JOIN_ABOUT_YOU,
  JOIN_AGE,
  JOIN_AGE_QUESTION,
  JOIN_AGREE,
  JOIN_AREA_QUESTION,
  JOIN_BAPTISM_INTEREST_QUESTION,
  JOIN_BAPTIZED_QUESTION,
  JOIN_CONSENT_QUESTION,
  JOIN_CONSENT_VERSION,
  JOIN_DECLINED,
  JOIN_EMAIL_QUESTION,
  JOIN_HEARD,
  JOIN_HEARD_QUESTION,
  JOIN_HOUSE_NO,
  JOIN_HOUSE_QUESTION,
  JOIN_HOUSE_YES,
  JOIN_KNOWS_QUESTION,
  JOIN_KNOWS_WHO_QUESTION,
  JOIN_LIFE,
  JOIN_LIFE_QUESTION,
  JOIN_NAME_KEYWORD,
  JOIN_NAME_MENU,
  JOIN_NAME_QUESTION,
  JOIN_OTHER_QUESTION,
  JOIN_PRAYER_QUESTION,
  JOIN_RETRY_CHOICE,
  JOIN_RETRY_TEXT,
  JOIN_VISIT,
  JOIN_VISIT_QUESTION,
  joinClose,
  joinEmailAsk,
} from "./join-copy";
import { CHOOSE, MAIN_MENU } from "./copy";
import { withHumanFirst } from "./messages";
import type { FlowDecision, FlowInput, FlowSession } from "./flow";
import type { BotMessage, JoinData } from "./types";
import type { ConnectResponseRow, ConnectSource } from "@/lib/missio/db-types";

export const JOIN_STEP_PREFIX = "join_";
export const MAX_JOIN_NAME = 80;
export const MAX_JOIN_EMAIL = 200;
export const MAX_JOIN_SHORT = 200;
export const MAX_JOIN_PRAYER = 1000;

/** Whole-message keywords that open the talk-through (any case). */
export const JOIN_KEYWORDS: ReadonlySet<string> = new Set(["join", "house church", "new"]);

const SKIP_WORDS = new Set(["skip", "skip it", "no thanks", "none"]);
/** At the prayer step, a plain "no" or "nothing" is a skip, not a request. */
const PRAYER_SKIP = new Set([...SKIP_WORDS, "no", "nothing", "not now", "no thank you"]);
const RESERVED = new Set([
  "menu", "main menu", "the menu", "back to the menu",
  "talk to a person", "a person", "person", "pastor", "a pastor", "talk to a pastor", "human", "talk to someone",
  "stop", "unsubscribe", "start",
]);
/** Main-menu titles are never an answer (e.g. a name): "I’m new here" typed at the name step is a miss. */
const MENU_TITLES: ReadonlySet<string> = new Set(MAIN_MENU.map((r) => r.title));
/** Same as the serve flow: from the second miss in a row at one step, “Talk to a person” goes first. */
export const JOIN_MISSES_BEFORE_HUMAN_FIRST = 2;

export type JoinStep =
  | "name" | "email" | "visit" | "area" | "house" | "knows" | "knows_who"
  | "age" | "life" | "life_other" | "heard" | "heard_other"
  | "baptized" | "baptism_interest" | "prayer" | "consent";

type Choice<T extends string> = { id: T; title: string; aliases?: readonly string[] };

const HOUSE: ReadonlyArray<Choice<"yes" | "no">> = [
  { id: "yes", title: JOIN_HOUSE_YES, aliases: ["yes"] },
  { id: "no", title: JOIN_HOUSE_NO, aliases: ["no", "not now"] },
];
const KNOWS: ReadonlyArray<Choice<"yes" | "no" | "skip">> = [
  { id: "yes", title: "Yes" },
  { id: "no", title: "No" },
  { id: "skip", title: "Skip" },
];
const YES_NO: ReadonlyArray<Choice<"yes" | "no">> = [
  { id: "yes", title: "Yes" },
  { id: "no", title: "No" },
];
const INTEREST: ReadonlyArray<Choice<"yes" | "maybe" | "no">> = [
  { id: "yes", title: "Yes" },
  { id: "maybe", title: "Maybe" },
  { id: "no", title: "No" },
];
const CONSENT: ReadonlyArray<Choice<"agree" | "no">> = [
  { id: "agree", title: JOIN_AGREE, aliases: ["agree", "yes"] },
  { id: "no", title: "No" },
];

/** Lowercase, curly quotes straightened, punctuation and dashes as spaces. "18-24" and "18–24" match. */
function loose(text: string | null | undefined): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/[‘’`']/g, "")
    .replace(/[^\p{L}\p{N}+@]+/gu, " ")
    .trim();
}

const typed = (input: FlowInput): string => (input.inbound.kind === "text" && !input.inbound.replyId ? (input.inbound.text ?? "").trim() : "");

const idFor = (step: JoinStep, value: string) => `join:${step}:${value}`;

function pick<T extends string>(step: JoinStep, options: ReadonlyArray<Choice<T>>, input: FlowInput): T | null {
  const reply = input.inbound.replyId;
  if (reply) {
    const hit = options.find((o) => idFor(step, o.id) === reply);
    if (hit) return hit.id;
  }
  if (input.inbound.kind !== "text") return null;
  const words = loose(input.inbound.text);
  if (!words) return null;
  const hit = options.find((o) => loose(o.title) === words || (o.aliases ?? []).some((a) => loose(a) === words));
  return hit?.id ?? null;
}

function list(step: JoinStep, body: string, options: ReadonlyArray<Choice<string>>): BotMessage {
  return { kind: "list", body, button: CHOOSE, rows: options.map((o) => ({ id: idFor(step, o.id), title: o.title })) };
}

function buttons(step: JoinStep, body: string, options: ReadonlyArray<Choice<string>>): BotMessage {
  return { kind: "buttons", body, buttons: options.map((o) => ({ id: idFor(step, o.id), title: o.title })) };
}

/** The question for a step, without any lead-in (welcome, thanks, section break). */
export function joinQuestion(step: JoinStep): BotMessage {
  switch (step) {
    case "name": return { kind: "text", body: JOIN_NAME_QUESTION };
    case "email": return { kind: "text", body: JOIN_EMAIL_QUESTION };
    case "visit": return list(step, JOIN_VISIT_QUESTION, JOIN_VISIT);
    case "area": return { kind: "text", body: JOIN_AREA_QUESTION };
    case "house": return buttons(step, JOIN_HOUSE_QUESTION, HOUSE);
    case "knows": return buttons(step, JOIN_KNOWS_QUESTION, KNOWS);
    case "knows_who": return { kind: "text", body: JOIN_KNOWS_WHO_QUESTION };
    case "age": return list(step, JOIN_AGE_QUESTION, JOIN_AGE);
    case "life": return list(step, JOIN_LIFE_QUESTION, JOIN_LIFE);
    case "life_other": return { kind: "text", body: JOIN_OTHER_QUESTION };
    case "heard": return list(step, JOIN_HEARD_QUESTION, JOIN_HEARD);
    case "heard_other": return { kind: "text", body: JOIN_OTHER_QUESTION };
    case "baptized": return buttons(step, JOIN_BAPTIZED_QUESTION, YES_NO);
    case "baptism_interest": return buttons(step, JOIN_BAPTISM_INTEREST_QUESTION, INTEREST);
    case "prayer": return { kind: "text", body: JOIN_PRAYER_QUESTION };
    case "consent": return buttons(step, JOIN_CONSENT_QUESTION, CONSENT);
  }
}

export function isJoinStep(step: string | null | undefined): boolean {
  return typeof step === "string" && step.startsWith(JOIN_STEP_PREFIX);
}

/** A whole-message JOIN / HOUSE CHURCH / NEW (typed, any case). */
export function isJoinKeyword(input: FlowInput): boolean {
  if (input.inbound.kind !== "text" || input.inbound.replyId) return false;
  return JOIN_KEYWORDS.has(loose(input.inbound.text));
}

export function firstNameOf(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  return first || null;
}

function at(step: JoinStep, data: JoinData, replies: BotMessage[]): FlowDecision {
  return { replies, session: { flow: "menu", step: `${JOIN_STEP_PREFIX}${step}`, data: { join: data }, failures: 0 } };
}

/** Open the talk-through. Menu opening for the two menu rows; Sunday opening for a keyword. */
export function startJoin(origin: "menu" | "keyword"): FlowDecision {
  return at("name", { origin }, [{ kind: "text", body: origin === "keyword" ? JOIN_NAME_KEYWORD : JOIN_NAME_MENU }]);
}

function miss(session: NonNullable<FlowSession>, step: JoinStep): FlowDecision {
  const question = joinQuestion(step);
  const message: BotMessage =
    question.kind === "text"
      ? { kind: "text", body: `${JOIN_RETRY_TEXT} ${question.body}` }
      : { ...question, body: `${JOIN_RETRY_CHOICE}\n\n${question.body}` };
  const failures = session.failures + 1;
  return {
    replies: [failures >= JOIN_MISSES_BEFORE_HUMAN_FIRST ? withHumanFirst(message) : message],
    session: { ...session, failures },
  };
}

/** Free text that isn't a reserved word, a tap, or empty. */
function freeText(input: FlowInput, max: number): string | null {
  const raw = typed(input).replace(/\s+/g, " ").trim();
  if (!raw) return null;
  if (RESERVED.has(loose(raw))) return null;
  if ([...MENU_TITLES].some((t) => loose(t) === loose(raw))) return null;
  return raw.slice(0, max);
}

function parseName(input: FlowInput): string | null {
  const name = freeText(input, MAX_JOIN_NAME + 1);
  if (!name || name.length < 2 || name.length > MAX_JOIN_NAME) return null;
  if (!/\p{L}/u.test(name) || /https?:\/\//i.test(name)) return null;
  if (SKIP_WORDS.has(loose(name))) return null;
  return name;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** After "know anyone": the section break, then age. */
function aboutYou(data: JoinData): FlowDecision {
  return at("age", data, [{ kind: "text", body: JOIN_ABOUT_YOU }, joinQuestion("age")]);
}

function stepOf(session: NonNullable<FlowSession>): JoinStep {
  return session.step.slice(JOIN_STEP_PREFIX.length) as JoinStep;
}

export function joinStep(session: NonNullable<FlowSession>, input: FlowInput): FlowDecision {
  const step = stepOf(session);
  const data: JoinData = { ...(session.data.join ?? { origin: "menu" }) };
  const text = typed(input);
  const isSkip = loose(text) === "skip";

  switch (step) {
    case "name": {
      const name = parseName(input);
      if (!name) return miss(session, step);
      return at("email", { ...data, name }, [{ kind: "text", body: joinEmailAsk(firstNameOf(name)) }]);
    }
    case "email": {
      if (isSkip) return at("visit", { ...data, email: null }, [joinQuestion("visit")]);
      if (!text || text.length > MAX_JOIN_EMAIL || !EMAIL.test(text)) return miss(session, step);
      return at("visit", { ...data, email: text.toLowerCase() }, [joinQuestion("visit")]);
    }
    case "visit": {
      const visit = pick(step, JOIN_VISIT, input);
      if (!visit) return miss(session, step);
      return at("area", { ...data, visitType: visit }, [joinQuestion("area")]);
    }
    case "area": {
      const area = freeText(input, MAX_JOIN_SHORT);
      if (!area || isSkip) return miss(session, step);
      // Area only. No house is looked up or suggested here.
      return at("house", { ...data, area }, [joinQuestion("house")]);
    }
    case "house": {
      const house = pick(step, HOUSE, input);
      if (!house) return miss(session, step);
      return at("knows", { ...data, wantsHouseChurch: house === "yes" }, [joinQuestion("knows")]);
    }
    case "knows": {
      const knows = pick(step, KNOWS, input);
      if (!knows) return miss(session, step);
      if (knows === "yes") return at("knows_who", { ...data, knowsSomeone: true }, [joinQuestion("knows_who")]);
      return aboutYou({ ...data, knowsSomeone: knows === "no" ? false : null, knowsSomeoneNames: null });
    }
    case "knows_who": {
      const who = freeText(input, MAX_JOIN_SHORT);
      if (!who || isSkip) return miss(session, step);
      return aboutYou({ ...data, knowsSomeoneNames: who });
    }
    case "age": {
      const age = pick(step, JOIN_AGE, input);
      if (!age) return miss(session, step);
      return at("life", { ...data, ageRange: age }, [joinQuestion("life")]);
    }
    case "life": {
      const life = pick(step, JOIN_LIFE, input);
      if (!life) return miss(session, step);
      if (life === "other") return at("life_other", { ...data, lifeStage: life }, [joinQuestion("life_other")]);
      return at("heard", { ...data, lifeStage: life, lifeStageOther: null }, [joinQuestion("heard")]);
    }
    case "life_other": {
      const other = freeText(input, MAX_JOIN_SHORT);
      if (!other || isSkip) return miss(session, step);
      return at("heard", { ...data, lifeStageOther: other }, [joinQuestion("heard")]);
    }
    case "heard": {
      const heard = pick(step, JOIN_HEARD, input);
      if (!heard) return miss(session, step);
      if (heard === "other") return at("heard_other", { ...data, heardAbout: heard }, [joinQuestion("heard_other")]);
      return at("baptized", { ...data, heardAbout: heard, heardAboutOther: null }, [joinQuestion("baptized")]);
    }
    case "heard_other": {
      const other = freeText(input, MAX_JOIN_SHORT);
      if (!other || isSkip) return miss(session, step);
      return at("baptized", { ...data, heardAboutOther: other }, [joinQuestion("baptized")]);
    }
    case "baptized": {
      const baptized = pick(step, YES_NO, input);
      if (!baptized) return miss(session, step);
      if (baptized === "yes") return at("prayer", { ...data, baptized: true, baptismInterest: null }, [joinQuestion("prayer")]);
      return at("baptism_interest", { ...data, baptized: false }, [joinQuestion("baptism_interest")]);
    }
    case "baptism_interest": {
      const interest = pick(step, INTEREST, input);
      if (!interest) return miss(session, step);
      return at("prayer", { ...data, baptismInterest: interest }, [joinQuestion("prayer")]);
    }
    case "prayer": {
      if (isSkip || PRAYER_SKIP.has(loose(text))) return at("consent", { ...data, wantsPrayer: false, prayerRequest: null }, [joinQuestion("consent")]);
      const request = freeText(input, MAX_JOIN_PRAYER);
      if (!request) return miss(session, step);
      return at("consent", { ...data, wantsPrayer: true, prayerRequest: request }, [joinQuestion("consent")]);
    }
    case "consent": {
      const answer = pick(step, CONSENT, input);
      if (!answer) return miss(session, step);
      // No: nothing is written. The session ends; "menu" starts again.
      if (answer === "no") return { replies: [{ kind: "text", body: JOIN_DECLINED }], session: { close: "cancelled" } };
      const answers = completeAnswers(data);
      if (!answers) return startJoin(data.origin ?? "menu");
      return {
        replies: [{ kind: "text", body: joinClose(firstNameOf(answers.name), answers.wantsHouseChurch) }],
        session: { flow: "rest", step: "done", data: {}, failures: 0 },
        joinResponse: answers,
      };
    }
    default:
      return startJoin(data.origin ?? "menu");
  }
}

/** Everything the talk-through collected, checked against the form's rules. */
export type JoinAnswers = {
  origin: "menu" | "keyword";
  name: string;
  email: string | null;
  visitType: (typeof JOIN_VISIT)[number]["id"];
  area: string;
  wantsHouseChurch: boolean;
  knowsSomeone: boolean | null;
  knowsSomeoneNames: string | null;
  ageRange: (typeof JOIN_AGE)[number]["id"];
  lifeStage: (typeof JOIN_LIFE)[number]["id"];
  lifeStageOther: string | null;
  heardAbout: (typeof JOIN_HEARD)[number]["id"];
  heardAboutOther: string | null;
  baptized: boolean;
  baptismInterest: "yes" | "maybe" | "no" | null;
  wantsPrayer: boolean;
  prayerRequest: string | null;
};

/** Null when a required answer is missing (an old or tampered session): start again rather than write half a row. */
export function completeAnswers(data: JoinData): JoinAnswers | null {
  const { name, visitType, area, wantsHouseChurch, ageRange, lifeStage, heardAbout, baptized } = data;
  if (!name || !visitType || !area || typeof wantsHouseChurch !== "boolean" || !ageRange || !lifeStage || !heardAbout || typeof baptized !== "boolean") return null;
  if (lifeStage === "other" && !data.lifeStageOther) return null;
  if (heardAbout === "other" && !data.heardAboutOther) return null;
  if (!baptized && !data.baptismInterest) return null;
  const knowsSomeone = typeof data.knowsSomeone === "boolean" ? data.knowsSomeone : null;
  if (knowsSomeone === true && !data.knowsSomeoneNames) return null;
  if (typeof data.wantsPrayer !== "boolean") return null;
  return {
    origin: data.origin ?? "menu",
    name,
    email: data.email ?? null,
    visitType,
    area,
    wantsHouseChurch,
    knowsSomeone,
    knowsSomeoneNames: knowsSomeone === true ? (data.knowsSomeoneNames ?? null) : null,
    ageRange,
    lifeStage,
    lifeStageOther: lifeStage === "other" ? (data.lifeStageOther ?? null) : null,
    heardAbout,
    heardAboutOther: heardAbout === "other" ? (data.heardAboutOther ?? null) : null,
    baptized,
    baptismInterest: baptized ? null : (data.baptismInterest ?? null),
    wantsPrayer: data.wantsPrayer,
    prayerRequest: data.wantsPrayer ? (data.prayerRequest ?? null) : null,
  };
}

/**
 * The connect card row (draft.md §9; Hub Data's 471 columns in db-types.ts).
 * campus defaults to potch; no house, no placement, no preferred house. The
 * 471 pair checks hold by construction: knows_someone_names only when
 * knows_someone is true, *_other only for "other", baptism_interest only
 * when baptized is false (completeAnswers nulls them otherwise).
 */
export type JoinResponseRow = Pick<
  ConnectResponseRow,
  | "org_id" | "name" | "phone" | "email" | "visit_type" | "area" | "wants_house_church"
  | "knows_someone" | "knows_someone_names" | "age_range" | "life_stage" | "life_stage_other"
  | "heard_about" | "heard_about_other" | "baptized" | "baptism_interest" | "wants_prayer"
  | "prayer_request" | "data_consent_at" | "consent_version"
> & {
  /** Service-role insert, like qr and pco. */
  source: Extract<ConnectSource, "whatsapp">;
  campus: "potch";
  whatsapp_opt_in: true;
  /** The sender's WhatsApp number (E.164). phone_e164 is filled by migration 332's trigger from this. */
  phone: string;
};

/**
 * What the engine hands the store: the person's answers plus the sender's
 * number and the server's consent time. No source, consent version or
 * opt-in: the store sets those itself (toJoinInsert).
 */
export type JoinResponseInput = Omit<JoinResponseRow, "source" | "campus" | "consent_version" | "whatsapp_opt_in">;

/** The answers as a store input. consentAt is the server clock at “I agree”, never their text. */
export function joinResponseInput(answers: JoinAnswers, ctx: { orgId: string; phoneE164: string; consentAt: Date }): JoinResponseInput {
  return {
    org_id: ctx.orgId,
    name: answers.name,
    phone: ctx.phoneE164,
    email: answers.email,
    visit_type: answers.visitType,
    area: answers.area,
    wants_house_church: answers.wantsHouseChurch,
    knows_someone: answers.knowsSomeone,
    knows_someone_names: answers.knowsSomeoneNames,
    age_range: answers.ageRange,
    life_stage: answers.lifeStage,
    life_stage_other: answers.lifeStageOther,
    heard_about: answers.heardAbout,
    heard_about_other: answers.heardAboutOther,
    baptized: answers.baptized,
    baptism_interest: answers.baptismInterest,
    wants_prayer: answers.wantsPrayer,
    prayer_request: answers.prayerRequest,
    data_consent_at: ctx.consentAt.toISOString(),
  };
}

/** @deprecated name kept for tests: the full row the store writes. */
export function joinResponseRow(answers: JoinAnswers, ctx: { orgId: string; phoneE164: string; consentAt: string }): JoinResponseRow {
  return toJoinInsert(joinResponseInput(answers, { ...ctx, consentAt: new Date(ctx.consentAt) }));
}

const VISIT_IDS: ReadonlySet<string> = new Set(JOIN_VISIT.map((o) => o.id));
const AGE_IDS: ReadonlySet<string> = new Set(JOIN_AGE.map((o) => o.id));
const LIFE_IDS: ReadonlySet<string> = new Set(JOIN_LIFE.map((o) => o.id));
const HEARD_IDS: ReadonlySet<string> = new Set(JOIN_HEARD.map((o) => o.id));
const INTEREST_IDS: ReadonlySet<string> = new Set(["yes", "maybe", "no"]);
const E164 = /^\+[1-9]\d{6,14}$/;

const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const nullOr = (v: unknown, ok: (v: unknown) => boolean) => v === null || ok(v);

/**
 * draft.md §10's application checks for a new submit, plus 471's pair
 * checks and enums. Returns the names of the rules broken (never values),
 * so a log line carries no personal detail. Empty means safe to write.
 */
export function joinInputProblems(input: JoinResponseInput): string[] {
  const p: string[] = [];
  const i = input as Record<string, unknown>;
  if (!text(i.org_id, 64)) p.push("org_id");
  if (!text(i.name, MAX_JOIN_NAME) || String(i.name).trim().length < 2) p.push("name");
  if (typeof i.phone !== "string" || !E164.test(i.phone)) p.push("phone");
  if (!nullOr(i.email, (v) => typeof v === "string" && v.length <= MAX_JOIN_EMAIL && EMAIL.test(v))) p.push("email");
  if (typeof i.visit_type !== "string" || !VISIT_IDS.has(i.visit_type)) p.push("visit_type");
  if (!text(i.area, MAX_JOIN_SHORT)) p.push("area");
  if (typeof i.wants_house_church !== "boolean") p.push("wants_house_church");
  if (!nullOr(i.knows_someone, (v) => typeof v === "boolean")) p.push("knows_someone");
  // 471: knows_someone_names only when knows_someone is true (and then required by the flow).
  if (i.knows_someone === true ? !text(i.knows_someone_names, MAX_JOIN_SHORT) : i.knows_someone_names !== null) p.push("knows_someone_names");
  if (typeof i.age_range !== "string" || !AGE_IDS.has(i.age_range)) p.push("age_range");
  if (typeof i.life_stage !== "string" || !LIFE_IDS.has(i.life_stage)) p.push("life_stage");
  if (i.life_stage === "other" ? !text(i.life_stage_other, MAX_JOIN_SHORT) : i.life_stage_other !== null) p.push("life_stage_other");
  if (typeof i.heard_about !== "string" || !HEARD_IDS.has(i.heard_about)) p.push("heard_about");
  if (i.heard_about === "other" ? !text(i.heard_about_other, MAX_JOIN_SHORT) : i.heard_about_other !== null) p.push("heard_about_other");
  if (typeof i.baptized !== "boolean") p.push("baptized");
  if (i.baptized === false ? !(typeof i.baptism_interest === "string" && INTEREST_IDS.has(i.baptism_interest)) : i.baptism_interest !== null) {
    p.push("baptism_interest");
  }
  if (typeof i.wants_prayer !== "boolean") p.push("wants_prayer");
  if (i.wants_prayer === true ? !text(i.prayer_request, MAX_JOIN_PRAYER) : i.prayer_request !== null) p.push("prayer_request");
  if (typeof i.data_consent_at !== "string" || Number.isNaN(Date.parse(i.data_consent_at))) p.push("data_consent_at");
  return p;
}

export class JoinRowInvalidError extends Error {
  constructor(readonly problems: string[]) {
    super(`[missio-whatsapp] join row refused: ${problems.join(", ")}`);
    this.name = "JoinRowInvalidError";
  }
}

/**
 * The exact service-role insert, field by field. Nothing else from the
 * caller gets through: no spread, so an unknown key, a source or a consent
 * version on the input is dropped. source, campus, consent_version and
 * whatsapp_opt_in are constants here. Throws JoinRowInvalidError when a
 * §10 / 471 rule is broken, so an invalid row is never written.
 */
export function toJoinInsert(input: JoinResponseInput): JoinResponseRow {
  const problems = joinInputProblems(input);
  if (problems.length > 0) throw new JoinRowInvalidError(problems);
  return {
    org_id: input.org_id,
    source: "whatsapp",
    name: input.name.trim(),
    phone: input.phone,
    email: input.email,
    visit_type: input.visit_type,
    area: String(input.area).trim(), // checked non-empty above
    campus: "potch",
    wants_house_church: input.wants_house_church,
    knows_someone: input.knows_someone,
    knows_someone_names: input.knows_someone_names,
    age_range: input.age_range,
    life_stage: input.life_stage,
    life_stage_other: input.life_stage_other,
    heard_about: input.heard_about,
    heard_about_other: input.heard_about_other,
    baptized: input.baptized,
    baptism_interest: input.baptism_interest,
    wants_prayer: input.wants_prayer,
    prayer_request: input.prayer_request,
    data_consent_at: input.data_consent_at,
    consent_version: JOIN_CONSENT_VERSION,
    whatsapp_opt_in: true,
  };
}
