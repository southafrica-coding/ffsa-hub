/**
 * Sundays UI types and pure helpers.
 *
 * These names and shapes match Hub Backend's contract in
 * `src/lib/missio/serve-join/pco-services.ts` and
 * GET /api/missio/sundays/teams/[teamId]/roster?plan=.
 * This mbox does not yet export the roster loader or `serviceTimes` on the
 * plan, so the UI owns this mirror. When Backend lands, swap the types and
 * `loadMissioSundayTeamRoster` to re-exports from pco-services.ts.
 *
 * Do not put real volunteer names, phones or emails in this file.
 */

import { isKnownServeTeamId, serveTeamLabel } from "@/lib/missio/serve-teams";

/** Mirrors Backend's normalizePcoTeamName. Kept here so this file stays client-safe. */
export function normalizePcoTeamName(value: string): string {
  return value
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export type PcoSundayServiceTime = {
  kind: "service" | "rehearsal" | "other";
  name: string | null;
  startsAt: string;
  endsAt: string | null;
};

export type PcoSundayPlan = {
  id: string;
  title: string | null;
  seriesTitle: string | null;
  /** PCO's human date label, e.g. "December 6, 2026". */
  dates: string | null;
  /** ISO timestamp of the first service time. */
  sortDate: string | null;
  /** ISO UTC, already sorted. Missing on the current plan loader — treat as []. */
  serviceTimes: Array<PcoSundayServiceTime>;
};

export type PcoSundayPositionCounts = {
  name: string;
  confirmed: number;
  pending: number;
  declined: number;
  stillNeeded: number;
};

export type PcoSundayTeam = {
  pcoTeamId: string;
  name: string;
  hubTeamId: string | null;
  isPublic: boolean;
  positions: PcoSundayPositionCounts[];
  confirmed: number;
  pending: number;
  declined: number;
  stillNeeded: number;
  slots: number;
};

export type PcoSundayStatus =
  | "ok"
  | "disabled"
  | "not_configured"
  | "no_upcoming_plan"
  | "unavailable"
  | "not_found";

export type PcoSundayResult = {
  status: PcoSundayStatus;
  serviceTypeId: string;
  plan: PcoSundayPlan | null;
  teams: PcoSundayTeam[];
  unmatchedHubTeamIds: string[];
  fetchedAt: string | null;
};

export type PcoRosterMemberStatus = "confirmed" | "pending" | "declined" | "not_scheduled";

export type PcoRosterMember = {
  pcoPersonId: string;
  name: string;
  positions: string[];
  selectedPlan: {
    status: PcoRosterMemberStatus;
    positions: string[];
    declineReason: string | null;
  };
  email: string | null;
  phone: string | null;
  /** Null means Backend has not provided a date (hide or show a dash). */
  lastServedAt: string | null;
  /** Null means couldn't load; [] means none. */
  blockouts: Array<{ startsAt: string; endsAt: string; reason: string | null; repeats: boolean }> | null;
  upcoming: Array<{ planId: string; sortDate: string; status: PcoRosterMemberStatus }>;
};

export type PcoSundayRoster = {
  status: PcoSundayStatus;
  team: { pcoTeamId: string; name: string; hubTeamId: string | null; isPublic: boolean } | null;
  plan: PcoSundayPlan | null;
  /** Next plans, up to 4, including the selected one. */
  plans: PcoSundayPlan[];
  members: PcoRosterMember[];
  partial: boolean;
  fetchedAt: string;
};

export type TeamFillState = "full" | "short" | "unfilled" | "pending" | "empty";

/** confirmed + pending of slots, matching the approved mockup's "2 of 3". */
export function filledCount(team: Pick<PcoSundayTeam, "confirmed" | "pending">): number {
  return team.confirmed + team.pending;
}

export function teamFillState(team: Pick<PcoSundayTeam, "confirmed" | "pending" | "stillNeeded" | "slots">): TeamFillState {
  if (team.slots <= 0 && team.stillNeeded <= 0) return "empty";
  if (team.stillNeeded <= 0 && team.pending > 0) return "pending";
  if (team.stillNeeded <= 0 && team.pending === 0 && team.confirmed > 0) return "full";
  if (team.stillNeeded > 0 && team.confirmed === 0 && team.pending === 0) return "unfilled";
  if (team.stillNeeded > 0) return "short";
  return "empty";
}

export function fillLabel(state: TeamFillState): string {
  switch (state) {
    case "full":
      return "Full";
    case "short":
      return "Short";
    case "unfilled":
      return "Unfilled";
    case "pending":
      return "Pending";
    default:
      return "No slots";
  }
}

export function memberStatusLabel(status: PcoRosterMemberStatus): string {
  switch (status) {
    case "confirmed":
      return "Confirmed";
    case "pending":
      return "Pending";
    case "declined":
      return "Declined";
    case "not_scheduled":
      return "Not scheduled";
    default:
      return "Unknown";
  }
}

/**
 * Public form key for ?team= on /serve/missio/join.
 * Prefer hubTeamId when it is a known serve-team id. Until Backend adds a
 * publicKey field, fall back to a name map in this UI file.
 */
const NAME_TO_PUBLIC_KEY: Record<string, string> = {
  "audio/visual": "tech-team",
  hospitality: "hospitality",
  intercession: "intercession",
  ushers: "welcoming",
  "kids ministry": "kids-church",
  "kids church": "kids-church",
  "setup/teardown team": "setup-and-set-down",
  "setup and set down": "setup-and-set-down",
};

export function publicTeamKey(team: { hubTeamId: string | null; name: string; isPublic: boolean }): string | null {
  if (!team.isPublic) return null;
  if (team.hubTeamId && isKnownServeTeamId(team.hubTeamId)) return team.hubTeamId;
  const mapped = NAME_TO_PUBLIC_KEY[normalizePcoTeamName(team.name)];
  return mapped && isKnownServeTeamId(mapped) ? mapped : null;
}

export function joinHref(publicKey: string): string {
  return `/serve/missio/join?team=${encodeURIComponent(publicKey)}`;
}

export function teamHref(pcoTeamId: string, planId?: string | null): string {
  const base = `/missio/sundays/team/${encodeURIComponent(pcoTeamId)}`;
  return planId ? `${base}?plan=${encodeURIComponent(planId)}` : base;
}

/** Display title: Setup uses the public-form wording; everyone else uses the PCO name. */
export function teamDisplayName(team: { name: string; hubTeamId: string | null }): string {
  if (team.hubTeamId === "setup-and-set-down") return "Setup and set down";
  return team.name;
}

export function teamPublicSubtitle(team: { name: string; hubTeamId: string | null; isPublic: boolean }): string | null {
  if (!team.isPublic) return "Invite-only · not on the public form";
  const key = publicTeamKey(team);
  if (!key) return "Public team";
  const formLabel = serveTeamLabel(key);
  if (formLabel === teamDisplayName(team) || formLabel === team.name) return "Public team";
  return `Public form: ${formLabel}`;
}

const TEAM_QUERY_ALIASES: Record<string, string> = {
  ushers: "welcoming",
  welcoming: "welcoming",
  "tech-team": "tech-team",
  tech: "tech-team",
  hospitality: "hospitality",
  intercession: "intercession",
  "kids-church": "kids-church",
  "kids-ministry": "kids-church",
  "setup-and-set-down": "setup-and-set-down",
};

/**
 * Resolve ?team= to a known public form id. Unknown values are ignored so
 * existing form behaviour is unchanged.
 */
export function resolvePreselectedTeamId(
  raw: string | null | undefined,
  teams: readonly { id: string }[]
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const aliased = TEAM_QUERY_ALIASES[trimmed.toLowerCase()] ?? trimmed;
  return teams.some((team) => team.id === aliased) ? aliased : null;
}

/** Digits only, with a leading 0 rewritten as the SA country code 27. */
export function intlPhoneDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) digits = `27${digits.slice(1)}`;
  return digits || null;
}

export function telHref(phone: string | null | undefined): string | null {
  const digits = intlPhoneDigits(phone);
  return digits ? `tel:+${digits}` : null;
}

export function whatsappHref(phone: string | null | undefined): string | null {
  const digits = intlPhoneDigits(phone);
  return digits ? `https://wa.me/${digits}` : null;
}

export function mailtoHref(email: string | null | undefined): string | null {
  const value = email?.trim();
  if (!value || !value.includes("@")) return null;
  return `mailto:${value}`;
}

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const TIME_ZONE = "Africa/Johannesburg";
export const EM_DASH = "—";

function asDate(value: string | number | Date | null | undefined): Date | null {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function zonedParts(date: Date, clock: "none" | "minutes"): Intl.DateTimeFormatPart[] | null {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: TIME_ZONE,
      hourCycle: "h23",
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      ...(clock === "minutes" ? { hour: "2-digit" as const, minute: "2-digit" as const } : {}),
    }).formatToParts(date);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string | null {
  return parts.find((item) => item.type === type)?.value ?? null;
}

function digits(value: string | null, width: number): string | null {
  if (value == null) return null;
  const text = value.replace(/\D/g, "").padStart(width, "0");
  return text.length === width ? text : null;
}

/** "Sunday 6 December 2026" in SAST, or the PCO dates label, or an em dash. */
export function formatPlanDate(plan: Pick<PcoSundayPlan, "sortDate" | "dates"> | null | undefined): string {
  const date = asDate(plan?.sortDate);
  if (date) {
    const parts = zonedParts(date, "none");
    if (parts) {
      const weekday = part(parts, "weekday");
      const day = Number(digits(part(parts, "day"), 2));
      const month = MONTHS_LONG[Number(digits(part(parts, "month"), 2)) - 1];
      const year = digits(part(parts, "year"), 4);
      if (weekday && day && month && year) return `${weekday} ${day} ${month} ${year}`;
    }
  }
  const fallback = plan?.dates?.trim();
  return fallback || EM_DASH;
}

/** Short chip label, e.g. "6 Dec". */
export function formatPlanChip(plan: Pick<PcoSundayPlan, "sortDate" | "dates">): string {
  const date = asDate(plan.sortDate);
  if (date) {
    const parts = zonedParts(date, "none");
    if (parts) {
      const day = Number(digits(part(parts, "day"), 2));
      const month = MONTHS_SHORT[Number(digits(part(parts, "month"), 2)) - 1];
      if (day && month) return `${day} ${month}`;
    }
  }
  return plan.dates?.trim() || "Plan";
}

/** "09:00" in SAST. Invalid instants become an em dash. */
export function formatSaHm(value: string | null | undefined): string {
  const date = asDate(value);
  if (!date) return EM_DASH;
  const parts = zonedParts(date, "minutes");
  if (!parts) return EM_DASH;
  let hour = digits(part(parts, "hour"), 2);
  const minute = digits(part(parts, "minute"), 2);
  if (!hour || !minute) return EM_DASH;
  if (hour === "24") hour = "00";
  return `${hour}:${minute}`;
}

export function formatServiceTimes(times: readonly PcoSundayServiceTime[] | null | undefined): string | null {
  if (!times?.length) return null;
  const services = times.filter((time) => time.kind === "service");
  const use = services.length > 0 ? services : [...times];
  const labels = use
    .map((time) => {
      const clock = formatSaHm(time.startsAt);
      if (clock === EM_DASH) return null;
      if (time.kind === "rehearsal") return `Rehearsal ${clock}`;
      if (time.kind === "other" && time.name) return `${time.name} ${clock}`;
      return clock;
    })
    .filter((label): label is string => Boolean(label));
  return labels.length ? labels.join(" · ") : null;
}

export function formatSyncedAt(fetchedAt: string | null | undefined): string | null {
  if (!fetchedAt) return null;
  const date = asDate(fetchedAt);
  if (!date) return null;
  const parts = zonedParts(date, "minutes");
  if (!parts) return null;
  const day = Number(digits(part(parts, "day"), 2));
  const month = MONTHS_SHORT[Number(digits(part(parts, "month"), 2)) - 1];
  const year = digits(part(parts, "year"), 4);
  const clock = formatSaHm(fetchedAt);
  if (!day || !month || !year || clock === EM_DASH) return null;
  return `Synced ${day} ${month} ${year}, ${clock} SAST`;
}

export function formatLastServed(value: string | null | undefined): string | null {
  if (value == null) return null;
  const date = asDate(value);
  if (!date) return EM_DASH;
  const parts = zonedParts(date, "none");
  if (!parts) return EM_DASH;
  const day = Number(digits(part(parts, "day"), 2));
  const month = MONTHS_SHORT[Number(digits(part(parts, "month"), 2)) - 1];
  const year = digits(part(parts, "year"), 4);
  if (!day || !month || !year) return EM_DASH;
  return `${day} ${month} ${year}`;
}

export function formatBlockout(
  blockout: { startsAt: string; endsAt: string; reason: string | null; repeats: boolean }
): string {
  const start = formatLastServed(blockout.startsAt) ?? EM_DASH;
  const end = formatLastServed(blockout.endsAt) ?? EM_DASH;
  const range = start === end ? start : `${start} – ${end}`;
  const bits = [range];
  if (blockout.reason?.trim()) bits.push(blockout.reason.trim());
  if (blockout.repeats) bits.push("repeats");
  return bits.join(" · ");
}

/** Generic copy for every PcoSundayStatus. Never include server text. */
export function sundayStatusCopy(status: PcoSundayStatus): { title: string; body: string; body2?: string } {
  switch (status) {
    case "not_configured":
      return {
        title: "Sundays aren’t linked yet",
        body: "When Planning Center is connected, this page will show the next Missio Sunday plan, who’s serving, and a way to invite people onto public teams.",
        body2: "Planning Center isn’t connected to the Hub yet, so there’s nothing to show.",
      };
    case "no_upcoming_plan":
      return {
        title: "No upcoming Sunday plan",
        body: "Planning Center has no future Missio Sunday plan to show. When the next plan is published, the teams and who’s serving will appear here.",
      };
    case "unavailable":
      return {
        title: "We couldn’t load this Sunday’s plan",
        body: "Try again in a moment. If it keeps happening, we’ll show the last plan we loaded when we can.",
      };
    case "not_found":
      return {
        title: "We couldn’t find that team",
        body: "It may have been removed from this Sunday’s plan. Go back to Sundays and try another team.",
      };
    case "disabled":
      return {
        title: "Sundays aren’t linked yet",
        body: "Sundays will show the Planning Center run sheet here: the next services, who’s serving and the plan notes.",
        body2: "Planning Center isn’t connected to the Hub yet, so there’s nothing to show.",
      };
    case "ok":
      return { title: "Sundays", body: "" };
    default:
      return {
        title: "We couldn’t load this Sunday’s plan",
        body: "Try again in a moment. If it keeps happening, we’ll show the last plan we loaded when we can.",
      };
  }
}

/** Normalise a plan from the current loader, which may omit serviceTimes. */
export function planWithServiceTimes(plan: {
  id: string;
  title: string | null;
  seriesTitle: string | null;
  dates: string | null;
  sortDate: string | null;
  serviceTimes?: PcoSundayServiceTime[] | null;
} | null): PcoSundayPlan | null {
  if (!plan) return null;
  return {
    id: plan.id,
    title: plan.title,
    seriesTitle: plan.seriesTitle,
    dates: plan.dates,
    sortDate: plan.sortDate,
    serviceTimes: Array.isArray(plan.serviceTimes) ? plan.serviceTimes : [],
  };
}

export function resultWithServiceTimes(result: {
  status: PcoSundayStatus | "disabled" | "not_configured" | "no_upcoming_plan" | "unavailable" | "ok";
  serviceTypeId: string;
  plan: {
    id: string;
    title: string | null;
    seriesTitle: string | null;
    dates: string | null;
    sortDate: string | null;
    serviceTimes?: PcoSundayServiceTime[] | null;
  } | null;
  teams: PcoSundayTeam[];
  unmatchedHubTeamIds: string[];
  fetchedAt: string | null;
}): PcoSundayResult {
  return {
    ...result,
    plan: planWithServiceTimes(result.plan),
  };
}

export const ROSTER_MEMBER_STATUS_ORDER: PcoRosterMemberStatus[] = [
  "confirmed",
  "pending",
  "declined",
  "not_scheduled",
];

export function groupMembersByStatus(
  members: readonly PcoRosterMember[]
): Array<{ status: PcoRosterMemberStatus; members: PcoRosterMember[] }> {
  return ROSTER_MEMBER_STATUS_ORDER.map((status) => ({
    status,
    members: members.filter((member) => member.selectedPlan.status === status),
  })).filter((group) => group.members.length > 0);
}
