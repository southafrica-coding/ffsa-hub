// Pure follow-up questions after the core serve answers, so a WhatsApp
// sign-up can collect the same profile the public form does. Client-safe.

import { DEFAULT_SERVE_FORM_QUESTIONS, type ServeFormQuestions } from "@/lib/missio/serve-form-config";
import { CAMPUS_LABEL } from "@/lib/missio/serve-join/labels";
import { TIME_LABELS, TIME_OPTIONS } from "@/lib/missio/serve-join/schema";
import { SERVE_CONSENT_DECLINED, SERVE_EMAIL_RETRY, SERVE_LAST_RETRY } from "./copy";
import type { FlowDecision, FlowInput, FlowSession } from "./flow";
import {
  campusMessage,
  consentMessage,
  emailMessage,
  houseChurchMessage,
  housesMessage,
  ID,
  lastNameMessage,
  photoMessage,
  thanksMessage,
  timeAddedMessage,
  timesMessage,
} from "./messages";
import type { SessionData } from "./types";

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SKIP = new Set(["skip", "none", "n/a", "na", "no", "no email", "no surname", "no last name", "i don't have one", "i dont have one"]);

export type ServeHouseChoice = { id: string; label: string; campus: "potch" | "jhb" };

export type ServeKnownProfile = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  inHouseChurch?: boolean | null;
  houseId?: string | null;
  campus?: "potch" | "jhb" | null;
};

export function questionsOf(input: FlowInput): ServeFormQuestions {
  return input.questions ?? DEFAULT_SERVE_FORM_QUESTIONS;
}

export function housesOf(input: FlowInput): readonly ServeHouseChoice[] {
  return input.houses ?? [];
}

export function seedServeData(profile: ServeKnownProfile | undefined, name: string | null): SessionData {
  const first = profile?.firstName?.trim() || name?.trim() || "";
  return {
    teams: [],
    page: 0,
    ...(first ? { serveName: first } : {}),
    ...(profile?.lastName?.trim() ? { lastName: profile.lastName.trim() } : {}),
    ...(profile?.email?.trim() ? { email: profile.email.trim() } : {}),
    ...(profile?.inHouseChurch != null ? { inHouseChurch: profile.inHouseChurch } : {}),
    ...(profile?.houseId ? { houseId: profile.houseId } : {}),
    ...(profile?.campus ? { campus: profile.campus } : {}),
  };
}

export function mergeProfile(data: SessionData, input: FlowInput): SessionData {
  const profile = input.profile;
  if (!profile) return data;
  return {
    ...data,
    serveName: data.serveName || profile.firstName?.trim() || undefined,
    lastName: data.lastName || profile.lastName?.trim() || undefined,
    email: data.email || profile.email?.trim() || undefined,
    inHouseChurch: data.inHouseChurch ?? profile.inHouseChurch ?? undefined,
    houseId: data.houseId || profile.houseId || undefined,
    campus: data.campus || profile.campus || undefined,
  };
}

function thanks(data: SessionData, input: FlowInput): FlowDecision {
  const teams = data.teams ?? [];
  return {
    replies: [thanksMessage(input.name ?? data.serveName ?? null, teams.map((t) => t.name))],
    session: { flow: "serve", step: "note", data, failures: 0 },
    interest: { teams, availability: data.availability, experience: data.experience },
  };
}

/** Next unanswered profile / consent question, or the thank-you write. */
export function continueSignup(data: SessionData, input: FlowInput): FlowDecision {
  const merged = mergeProfile(data, input);
  const questions = questionsOf(input);
  const houses = housesOf(input);

  if (!merged.lastName && !merged.lastNameSkipped) {
    return { replies: [lastNameMessage()], session: { flow: "serve", step: "last", data: merged, failures: 0 } };
  }
  if (!merged.email && !merged.emailSkipped) {
    return { replies: [emailMessage()], session: { flow: "serve", step: "email", data: merged, failures: 0 } };
  }
  if (questions.houseChurch) {
    if (merged.inHouseChurch == null) {
      return { replies: [houseChurchMessage()], session: { flow: "serve", step: "house", data: merged, failures: 0 } };
    }
    if (merged.inHouseChurch && !merged.houseId) {
      if (houses.length === 0) {
        // Can't collect a house id without a list; ask campus instead so we still have a placement.
        return { replies: [campusMessage()], session: { flow: "serve", step: "campus", data: { ...merged, inHouseChurch: false }, failures: 0 } };
      }
      return {
        replies: [housesMessage(houses, 0)],
        session: { flow: "serve", step: "which_house", data: { ...merged, page: 0 }, failures: 0 },
      };
    }
    if (!merged.inHouseChurch && !merged.campus) {
      return { replies: [campusMessage()], session: { flow: "serve", step: "campus", data: merged, failures: 0 } };
    }
  }
  if (questions.availability && !(merged.timeIds && merged.timeIds.length > 0)) {
    return { replies: [timesMessage([])], session: { flow: "serve", step: "times", data: { ...merged, timeIds: [] }, failures: 0 } };
  }
  if (merged.dataConsent !== true || merged.whatsappOptIn !== true) {
    return { replies: [consentMessage()], session: { flow: "serve", step: "consent", data: merged, failures: 0 } };
  }
  if (merged.photoConsent === undefined) {
    return { replies: [photoMessage()], session: { flow: "serve", step: "photo", data: merged, failures: 0 } };
  }
  return thanks(merged, input);
}

export function isSkip(words: string): boolean {
  return SKIP.has(words);
}

export function parseEmail(text: string | null): { email: string } | { skip: true } | null {
  const raw = (text ?? "").trim();
  if (!raw) return null;
  const key = raw.toLowerCase().replace(/\s+/g, " ");
  if (isSkip(key)) return { skip: true };
  if (EMAIL_PATTERN.test(raw) && raw.length <= 200) return { email: raw };
  return null;
}

export function parseLastName(text: string | null): { lastName: string } | { skip: true } | null {
  const raw = (text ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return null;
  if (isSkip(raw.toLowerCase())) return { skip: true };
  if (raw.length > 80) return null;
  if (!/\p{L}/u.test(raw)) return null;
  if (/https?:\/\//i.test(raw)) return null;
  return { lastName: raw };
}

export function houseFromInput(input: FlowInput): { house: ServeHouseChoice } | { page: number } | { yes: boolean } | null {
  const id = input.inbound.replyId;
  if (id === ID.houseYes) return { yes: true };
  if (id === ID.houseNo) return { yes: false };
  if (id?.startsWith(ID.housesPagePrefix)) {
    const page = Number(id.slice(ID.housesPagePrefix.length));
    return Number.isInteger(page) && page >= 0 ? { page } : null;
  }
  if (id?.startsWith(ID.housePrefix)) {
    const houseId = id.slice(ID.housePrefix.length);
    const house = housesOf(input).find((h) => h.id === houseId);
    if (house) return { house };
  }
  const words = (input.inbound.kind === "text" ? (input.inbound.text ?? "") : "").trim().toLowerCase();
  if (words === "yes") return { yes: true };
  if (words === "not yet" || words === "no") return { yes: false };
  const house = housesOf(input).find((h) => h.label.toLowerCase() === words);
  return house ? { house } : null;
}

export function campusFromInput(input: FlowInput): "potch" | "jhb" | null {
  const id = input.inbound.replyId;
  if (id === `${ID.campusPrefix}potch`) return "potch";
  if (id === `${ID.campusPrefix}jhb`) return "jhb";
  const words = (input.inbound.kind === "text" ? (input.inbound.text ?? "") : "").trim().toLowerCase();
  if (!words) return null;
  if (words === "potch" || words === CAMPUS_LABEL.potch.toLowerCase() || words === "missio potch") return "potch";
  if (words === "jhb" || words === "johannesburg" || words === CAMPUS_LABEL.jhb.toLowerCase() || words === "missio jhb") return "jhb";
  return null;
}

export function timeFromInput(input: FlowInput): { time: (typeof TIME_OPTIONS)[number] } | { more: true } | { done: true } | null {
  const id = input.inbound.replyId;
  if (id === ID.timeMore) return { more: true };
  if (id === ID.timeDone) return { done: true };
  if (id?.startsWith(ID.timePrefix)) {
    const time = id.slice(ID.timePrefix.length);
    if ((TIME_OPTIONS as readonly string[]).includes(time)) return { time: time as (typeof TIME_OPTIONS)[number] };
  }
  const words = (input.inbound.kind === "text" ? (input.inbound.text ?? "") : "").trim().toLowerCase();
  if (words === "done") return { done: true };
  if (words === "add another") return { more: true };
  const found = TIME_OPTIONS.find((t) => TIME_LABELS[t].toLowerCase() === words || t === words);
  return found ? { time: found } : null;
}

export function consentDeclined(): FlowDecision {
  return { replies: [{ kind: "text", body: SERVE_CONSENT_DECLINED }], session: { close: "cancelled" } };
}

export function lastRetryMessage(): { kind: "text"; body: string } {
  return { kind: "text", body: SERVE_LAST_RETRY };
}

export function emailRetryMessage(): { kind: "text"; body: string } {
  return { kind: "text", body: SERVE_EMAIL_RETRY };
}

export function addTime(data: SessionData, time: (typeof TIME_OPTIONS)[number]): FlowDecision {
  const timeIds = [...(data.timeIds ?? [])];
  if (!timeIds.includes(time) && timeIds.length < TIME_OPTIONS.length) timeIds.push(time);
  return {
    replies: [timeAddedMessage(TIME_LABELS[time])],
    session: { flow: "serve", step: "times_added", data: { ...data, timeIds }, failures: 0 },
  };
}

/** Exported for tests. */
export type { FlowSession };
