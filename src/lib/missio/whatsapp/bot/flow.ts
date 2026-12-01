// ────────────────────────────────────────────────────────────
// Missio WhatsApp menu — what to answer (pure)
// ────────────────────────────────────────────────────────────
// Client-safe and pure: given where someone is and what they sent, say
// what to send back and where they are next. engine.ts does the guards
// (opt-out, pause, 24 hours, one answer per wamid) and the writes.
//
// Reading a reply: the tapped id first, then the exact words (any case,
// curly quotes and trailing punctuation ignored). At any step:
//   "talk to a person" / "person" / "pastor" / "human"  → a pastor takes it
//   "menu"                                               → the welcome list
// "menu" always starts over: this PR has no step that needs confirming
// before it is dropped, so an unfinished serving answer is just left.
//
// After a flow ends the session rests: nothing is sent for "thanks!" etc.
// until they type "menu" or a pastor-word, or the rest runs out
// (SESSION_IDLE_MS), when the next message gets the welcome again.

import {
  AVAILABILITY,
  EXPERIENCE,
  HANDOFF_DEFERRED,
  HANDOFF_HUMAN,
  MAIN_MENU,
  ONRAMP_ASK_NAME_NEW,
  ONRAMP_ASK_NAME_SERVE,
  ONRAMP_NAME_RETRY,
  SERVE_CLOSE,
  onrampLink,
  type MenuId,
} from "./copy";
import {
  addedMessage,
  availabilityMessage,
  experienceMessage,
  campusMessage,
  consentMessage,
  firstTeamsMessage,
  houseChurchMessage,
  housesMessage,
  HUMAN_ID,
  ID,
  otherTeamMessage,
  photoMessage,
  thanksMessage,
  timeAddedMessage,
  timesMessage,
  welcomeMessage,
  withFallback,
  withHumanFirst,
} from "./messages";
import type { ServeFormQuestions } from "@/lib/missio/serve-form-config";
import { isJoinKeyword, isJoinStep, joinStep, startJoin, type JoinAnswers } from "./join-flow";
import { splitName } from "@/lib/missio/serve-join/labels";
import { TIME_LABELS } from "@/lib/missio/serve-join/schema";
import type { BotHandoffReason, BotMessage, ServeTeam, SessionData, SessionFlow, Team } from "./types";
import {
  addTime,
  campusFromInput,
  consentDeclined,
  continueSignup,
  emailRetryMessage,
  houseFromInput,
  lastRetryMessage,
  parseEmail,
  parseLastName,
  seedServeData,
  timeFromInput,
  type ServeHouseChoice,
  type ServeKnownProfile,
} from "./serve-followup";

/** A session untouched this long is over: the next message starts with the welcome. */
export const SESSION_IDLE_MS = 6 * 60 * 60 * 1000;
/** Misses at one step before "Talk to a person" goes first. */
export const MISSES_BEFORE_HUMAN_FIRST = 2;
export const MAX_NOTE = 1000;
export const MAX_ONRAMP_NAME = 80;
export const MAX_OTHER_TEAM = 60;
export const MAX_TEAMS = 10;

export type FlowSession = { flow: SessionFlow; step: string; data: SessionData; failures: number } | null;

export type FlowInput = {
  session: FlowSession;
  inbound: { kind: "text" | "placeholder"; text: string | null; replyId: string | null };
  /** Live teams (or the fallback list), alphabetical. */
  teams: readonly Team[];
  /** Their first name for the thank-you, when we know it. */
  name: string | null;
  /** When true, “I’m new” and “I want to serve” open the serve-join form on-ramp. Default off. */
  onrampEnabled?: boolean;
  /**
   * isMissioWaJoinEnabled() / joinEnabled. When true, “I’m new here”, “Find a house church”
   * and the keywords JOIN / HOUSE CHURCH / NEW open the join talk-through
   * (join-flow.ts). “I’m new here” then never opens the serve on-ramp, even
   * with onrampEnabled. Default off: routing is unchanged.
   */
  joinEnabled?: boolean;
  /** Visible form questions; defaults to every optional question on. */
  questions?: ServeFormQuestions;
  houses?: readonly ServeHouseChoice[];
  /** Already known from a uniquely matched contact. Unasked when present. */
  profile?: ServeKnownProfile;
};

export type FlowDecision = {
  replies: BotMessage[];
  /** Next session state; "close" ends it; null leaves it as it is. */
  session: { flow: SessionFlow; step: string; data: SessionData; failures: number } | { close: "handed_off" | "cancelled" } | null;
  handoff?: BotHandoffReason;
  /** Write a serving interest now (the thank-you says we have). */
  interest?: { teams: ServeTeam[]; availability: SessionData["availability"]; experience: SessionData["experience"] };
  /** Add this note to the interest written at the thank-you. */
  note?: string;
  /** Issue a personal /serve/missio/join link and replace {{JOIN_URL}} in replies. */
  issueJoinLink?: { name: string };
  /** Join talk-through: they agreed at consent. Write the connect card row, then send. */
  joinResponse?: JoinAnswers;
};

const HUMAN_WORDS = new Set(["talk to a person", "a person", "person", "pastor", "a pastor", "talk to a pastor", "human", "talk to someone"]);
const MENU_WORDS = new Set(["menu", "main menu", "the menu", "back to the menu"]);

/** Lowercase, straight quotes, single spaces, no trailing . ! ? */
export function normalise(text: string | null | undefined): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/^["'\s]+|["'\s]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/u, "")
    .trim();
}

function said(input: FlowInput): string {
  return input.inbound.kind === "text" ? normalise(input.inbound.text) : "";
}

export function isHumanRequest(input: FlowInput): boolean {
  return input.inbound.replyId === HUMAN_ID || HUMAN_WORDS.has(said(input));
}

export function isMenuRequest(input: FlowInput): boolean {
  return MENU_WORDS.has(said(input));
}

const DEFERRED: ReadonlySet<MenuId> = new Set(["new", "house", "care", "feedback"]);

/** A main-menu choice from a tap or the words: the row's id, its title, or the id itself ("serve"). */
export function mainChoice(input: FlowInput): MenuId | null {
  const id = input.inbound.replyId;
  if (id && MAIN_MENU.some((row) => row.id === id)) return id as MenuId;
  const words = said(input);
  if (!words) return null;
  const row = MAIN_MENU.find((r) => normalise(r.title) === words || r.id === words);
  return row?.id ?? null;
}

export function welcome(): FlowDecision {
  return { replies: [welcomeMessage()], session: { flow: "menu", step: "main", data: {}, failures: 0 } };
}

function handoff(reason: "human" | "deferred"): FlowDecision {
  return { replies: [{ kind: "text", body: reason === "human" ? HANDOFF_HUMAN : HANDOFF_DEFERRED }], session: { close: "handed_off" }, handoff: reason };
}

function startServe(teams: readonly Team[], name: string | null, profile?: ServeKnownProfile): FlowDecision {
  const data = seedServeData(profile, name);
  if (!data.serveName) {
    return {
      replies: [{ kind: "text", body: ONRAMP_ASK_NAME_SERVE }],
      session: { flow: "serve", step: "name", data, failures: 0 },
    };
  }
  return { replies: [firstTeamsMessage(teams)], session: { flow: "serve", step: "teams", data, failures: 0 } };
}

function startOnramp(kind: "new" | "serve"): FlowDecision {
  const body = kind === "new" ? ONRAMP_ASK_NAME_NEW : ONRAMP_ASK_NAME_SERVE;
  return { replies: [{ kind: "text", body }], session: { flow: "onramp", step: "name", data: { onrampKind: kind }, failures: 0 } };
}

function choose(
  choice: MenuId,
  teams: readonly Team[],
  onrampEnabled = false,
  name: string | null = null,
  profile?: ServeKnownProfile,
): FlowDecision {
  if (choice === "human") return handoff("human");
  if (onrampEnabled && (choice === "new" || choice === "serve")) return startOnramp(choice);
  if (DEFERRED.has(choice)) return handoff("deferred");
  return startServe(teams, name, profile);
}

function parseOnrampName(text: string | null, replyId: string | null): string | null {
  if (replyId) return null;
  const name = (text ?? "").replace(/\s+/g, " ").trim();
  if (!name || name.length > MAX_ONRAMP_NAME) return null;
  if (!/\p{L}/u.test(name)) return null;
  if (/https?:\/\//i.test(name)) return null;
  const key = normalise(name);
  if (HUMAN_WORDS.has(key) || MENU_WORDS.has(key) || key === "stop" || key === "unsubscribe") return null;
  return name;
}

function onrampStep(session: NonNullable<FlowSession>, input: FlowInput): FlowDecision {
  const kind = session.data.onrampKind === "new" ? "new" : "serve";
  if (session.step === "name") {
    const name = parseOnrampName(input.inbound.kind === "text" ? input.inbound.text : null, input.inbound.replyId);
    if (!name) {
      const failures = session.failures + 1;
      if (failures >= MISSES_BEFORE_HUMAN_FIRST) return handoff("human");
      return { replies: [{ kind: "text", body: ONRAMP_NAME_RETRY }], session: { ...session, failures } };
    }
    return {
      replies: [{ kind: "text", body: onrampLink(name) }],
      session: { flow: "onramp", step: "sent", data: { onrampKind: kind, onrampName: name }, failures: 0 },
      issueJoinLink: { name },
    };
  }
  if (session.step === "sent") {
    const name = session.data.onrampName;
    if (!name) return startOnramp(kind);
    return {
      replies: [{ kind: "text", body: onrampLink(name) }],
      session: { flow: "onramp", step: "sent", data: { onrampKind: kind, onrampName: name }, failures: 0 },
      issueJoinLink: { name },
    };
  }
  return welcome();
}

/** The prompt for the step they're on, to send again after a miss. */
function promptFor(session: NonNullable<FlowSession>, input: FlowInput): BotMessage {
  const teams = input.teams;
  const name = input.name;
  const chosen = session.data.teams ?? [];
  switch (`${session.flow}:${session.step}`) {
    case "serve:name":
      return { kind: "text", body: ONRAMP_ASK_NAME_SERVE };
    case "serve:teams":
      return firstTeamsMessage(teams, chosen, session.data.page ?? 0);
    case "serve:other":
      return otherTeamMessage();
    case "serve:added":
      return addedMessage(chosen[chosen.length - 1]?.name ?? "that");
    case "serve:availability":
      return availabilityMessage();
    case "serve:experience":
      return experienceMessage();
    case "serve:last":
      return lastRetryMessage();
    case "serve:email":
      return emailRetryMessage();
    case "serve:house":
      return houseChurchMessage();
    case "serve:which_house":
      return housesMessage(input.houses ?? [], session.data.page ?? 0);
    case "serve:campus":
      return campusMessage();
    case "serve:times":
      return timesMessage(session.data.timeIds ?? []);
    case "serve:times_added": {
      const ids = session.data.timeIds ?? [];
      const last = ids[ids.length - 1];
      return last ? timeAddedMessage(TIME_LABELS[last as keyof typeof TIME_LABELS] ?? last) : timesMessage(ids);
    }
    case "serve:consent":
      return consentMessage();
    case "serve:photo":
      return photoMessage();
    case "serve:note":
      return thanksMessage(name, chosen.map((t) => t.name));
    case "onramp:name":
      return { kind: "text", body: session.data.onrampKind === "new" ? ONRAMP_ASK_NAME_NEW : ONRAMP_ASK_NAME_SERVE };
    case "onramp:sent":
      return { kind: "text", body: onrampLink(session.data.onrampName ?? "") };
    default:
      return welcomeMessage();
  }
}

function miss(session: NonNullable<FlowSession>, input: FlowInput): FlowDecision {
  const failures = session.failures + 1;
  let message = withFallback(promptFor(session, input));
  if (failures >= MISSES_BEFORE_HUMAN_FIRST) message = withHumanFirst(message);
  return { replies: [message], session: { ...session, failures } };
}

function teamFromInput(input: FlowInput): { team: Team } | { other: true } | { page: number } | null {
  const id = input.inbound.replyId;
  if (id === ID.teamOther) return { other: true };
  if (id?.startsWith(ID.teamsPagePrefix)) {
    const page = Number(id.slice(ID.teamsPagePrefix.length));
    return Number.isInteger(page) && page >= 0 ? { page } : null;
  }
  if (id?.startsWith(ID.teamPrefix)) {
    const team = input.teams.find((t) => t.id === id.slice(ID.teamPrefix.length));
    if (team) return { team };
  }
  const words = said(input);
  if (!words) return null;
  if (words === "other") return { other: true };
  const team = input.teams.find((t) => normalise(t.name) === words);
  return team ? { team } : null;
}

function addTeam(data: SessionData, team: ServeTeam): FlowDecision {
  const teams = [...(data.teams ?? [])];
  const dupe = teams.some((t) => (team.id ? t.id === team.id : normalise(t.name) === normalise(team.name)));
  if (!dupe && teams.length < MAX_TEAMS) teams.push(team);
  return { replies: [addedMessage(team.name)], session: { flow: "serve", step: "added", data: { ...data, teams, page: 0 }, failures: 0 } };
}

function toAvailability(data: SessionData): FlowDecision {
  return { replies: [availabilityMessage()], session: { flow: "serve", step: "availability", data, failures: 0 } };
}

function serveStep(session: NonNullable<FlowSession>, input: FlowInput): FlowDecision {
  const data = session.data;
  const chosen = data.teams ?? [];
  const words = said(input);
  const id = input.inbound.replyId;

  switch (session.step) {
    case "name": {
      const name = parseOnrampName(input.inbound.kind === "text" ? input.inbound.text : null, input.inbound.replyId);
      if (!name) return miss(session, input);
      const split = splitName(name);
      const seeded = seedServeData(input.profile, split.firstName);
      return {
        replies: [firstTeamsMessage(input.teams)],
        session: {
          flow: "serve",
          step: "teams",
          data: {
            ...seeded,
            teams: [],
            page: 0,
            serveName: split.firstName,
            lastName: split.lastName || seeded.lastName,
          },
          failures: 0,
        },
      };
    }
    case "teams":
    case "added": {
      if (chosen.length > 0 && (id === ID.serveDone || words === "done")) return toAvailability(data);
      if (id === ID.serveMore || words === "add another") {
        return { replies: [firstTeamsMessage(input.teams, chosen, 0)], session: { flow: "serve", step: "teams", data: { ...data, page: 0 }, failures: 0 } };
      }
      const pick = teamFromInput(input);
      if (pick && "team" in pick) return addTeam(data, { id: pick.team.id, name: pick.team.name });
      if (pick && "other" in pick) return { replies: [otherTeamMessage()], session: { flow: "serve", step: "other", data, failures: 0 } };
      if (pick && "page" in pick) {
        return {
          replies: [firstTeamsMessage(input.teams, chosen, pick.page)],
          session: { flow: "serve", step: "teams", data: { ...data, page: pick.page }, failures: 0 },
        };
      }
      return miss(session, input);
    }
    case "other": {
      const typed = input.inbound.kind === "text" ? (input.inbound.text ?? "").replace(/\s+/g, " ").trim() : "";
      // A tap on an old list row still counts as picking that team.
      const pick = teamFromInput(input);
      if (pick && "team" in pick) return addTeam(data, { id: pick.team.id, name: pick.team.name });
      if (!typed || id) return miss(session, input);
      return addTeam(data, { id: null, name: typed.slice(0, MAX_OTHER_TEAM) });
    }
    case "availability": {
      const found = AVAILABILITY.find((a) => id === `${ID.availPrefix}${a.id}` || normalise(a.title) === words);
      if (!found) return miss(session, input);
      return { replies: [experienceMessage()], session: { flow: "serve", step: "experience", data: { ...data, availability: found.id }, failures: 0 } };
    }
    case "experience": {
      const found = EXPERIENCE.find((e) => id === `${ID.expPrefix}${e.id}` || normalise(e.title) === words);
      if (!found) return miss(session, input);
      return continueSignup({ ...data, experience: found.id }, input);
    }
    case "last": {
      if (input.inbound.replyId) return miss(session, input);
      const parsed = parseLastName(input.inbound.text);
      if (!parsed) return miss(session, input);
      if ("skip" in parsed) return continueSignup({ ...data, lastNameSkipped: true }, input);
      return continueSignup({ ...data, lastName: parsed.lastName }, input);
    }
    case "email": {
      if (input.inbound.replyId) return miss(session, input);
      const parsed = parseEmail(input.inbound.text);
      if (!parsed) return miss(session, input);
      if ("skip" in parsed) return continueSignup({ ...data, emailSkipped: true }, input);
      return continueSignup({ ...data, email: parsed.email }, input);
    }
    case "house": {
      const pick = houseFromInput(input);
      if (!pick || !("yes" in pick)) return miss(session, input);
      return continueSignup({ ...data, inHouseChurch: pick.yes, houseId: pick.yes ? data.houseId : undefined }, input);
    }
    case "which_house": {
      const pick = houseFromInput(input);
      if (pick && "page" in pick) {
        return {
          replies: [housesMessage(input.houses ?? [], pick.page)],
          session: { flow: "serve", step: "which_house", data: { ...data, page: pick.page }, failures: 0 },
        };
      }
      if (pick && "house" in pick) {
        return continueSignup({ ...data, inHouseChurch: true, houseId: pick.house.id, campus: pick.house.campus }, input);
      }
      return miss(session, input);
    }
    case "campus": {
      const campus = campusFromInput(input);
      if (!campus) return miss(session, input);
      return continueSignup({ ...data, campus, inHouseChurch: data.inHouseChurch ?? false, houseId: undefined }, input);
    }
    case "times":
    case "times_added": {
      const pick = timeFromInput(input);
      if (pick && "more" in pick) {
        return { replies: [timesMessage(data.timeIds ?? [])], session: { flow: "serve", step: "times", data, failures: 0 } };
      }
      if (pick && "done" in pick) {
        if (!(data.timeIds && data.timeIds.length > 0)) return miss(session, input);
        return continueSignup(data, input);
      }
      if (pick && "time" in pick) return addTime(data, pick.time);
      return miss(session, input);
    }
    case "consent": {
      const agreed = id === ID.consentYes || words === "i agree" || words === "agree" || words === "yes";
      const declined = id === ID.consentNo || words === "no";
      if (declined) return consentDeclined();
      if (!agreed) return miss(session, input);
      return continueSignup({ ...data, dataConsent: true, whatsappOptIn: true }, input);
    }
    case "photo": {
      const yes = id === ID.photoYes || words === "yes";
      const no = id === ID.photoNo || words === "no";
      if (!yes && !no) return miss(session, input);
      return continueSignup({ ...data, photoConsent: yes }, input);
    }
    case "note": {
      const rest = { flow: "rest" as const, step: "done", data: { interestId: data.interestId }, failures: 0 };
      if (id === ID.noteDone || words === "done") return { replies: [{ kind: "text", body: SERVE_CLOSE }], session: rest };
      const typed = input.inbound.kind === "text" && !id ? (input.inbound.text ?? "").trim() : "";
      if (!typed) return miss(session, input);
      return { replies: [{ kind: "text", body: SERVE_CLOSE }], session: rest, note: typed.slice(0, MAX_NOTE) };
    }
    default:
      return welcome();
  }
}

/**
 * What to answer. Assumes the guards passed (not opted out, bot on, inside
 * the 24 hours) and that this message hasn't been answered before.
 */
export function decide(input: FlowInput): FlowDecision {
  if (isHumanRequest(input)) return handoff("human");
  if (isMenuRequest(input)) return welcome();

  const onramp = Boolean(input.onrampEnabled);
  const join = Boolean(input.joinEnabled);
  // With the join flag on, “I’m new here” and “Find a house church” are the
  // join talk-through, never the serve on-ramp or a pastor hand-off.
  const go = (choice: MenuId): FlowDecision =>
    join && (choice === "new" || choice === "house") ? startJoin("menu") : choose(choice, input.teams, onramp, input.name);
  const session = input.session;
  const midJoin = join && session?.flow === "menu" && isJoinStep(session.step);
  // Keywords only when they are not already mid-flow: no session, resting, or at the main menu.
  const keywordOpen = join && !midJoin && (!session || session.flow === "rest" || session.flow === "menu") && isJoinKeyword(input);
  if (keywordOpen) return startJoin("keyword");

  if (!session) {
    // A first message: a recognised choice goes straight there; anything else gets the welcome.
    const choice = mainChoice(input);
    return choice ? go(choice) : welcome();
  }

  if (session.flow === "rest") {
    // A tap on an old menu still works; anything else waits for a pastor or "menu".
    const choice = input.inbound.replyId ? mainChoice(input) : null;
    return choice ? go(choice) : { replies: [], session: null };
  }

  if (midJoin) {
    // A tap on the main menu (an older message) changes course; typed words are answers.
    if (input.inbound.replyId && MAIN_MENU.some((r) => r.id === input.inbound.replyId)) return go(input.inbound.replyId as MenuId);
    return joinStep(session, input);
  }

  if (session.flow === "menu") {
    const choice = mainChoice(input);
    return choice ? go(choice) : miss(session, input);
  }

  // The join flag flipped on while an old serve on-ramp “I’m new” session
  // was open. A menu choice (tapped or typed) goes there; at the name step
  // the typed name carries over into the join talk-through; after the link
  // was sent, the talk-through starts again cleanly. Never the serve link.
  if (join && session.flow === "onramp" && session.data.onrampKind === "new") {
    const choice = mainChoice(input);
    if (choice) return go(choice);
    if (session.step === "name") return joinStep({ flow: "menu", step: "join_name", data: { join: { origin: "menu" } }, failures: 0 }, input);
    return startJoin("menu");
  }

  // Mid-serve or mid-on-ramp, a tap on the main menu (an older message) changes course.
  if (input.inbound.replyId && MAIN_MENU.some((r) => r.id === input.inbound.replyId)) {
    return go(input.inbound.replyId as MenuId);
  }
  if (session.flow === "onramp") return onrampStep(session, input);
  return serveStep(session, input);
}

/** "Bot is asking which team" — or null when the bot isn't mid-flow. */
export function sessionActive(session: { flow: SessionFlow; closed_at?: string | null } | null): boolean {
  return Boolean(session && !session.closed_at && session.flow !== "rest");
}
