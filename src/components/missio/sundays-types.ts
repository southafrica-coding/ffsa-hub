/**
 * Sundays UI helpers. Types are re-exported from Hub Backend's
 * pco-services.ts and pco-roster.ts (server-only modules). This file stays
 * client-safe: type-only imports, no server values.
 */

import type {
  PcoPublicTeamKey,
  PcoServiceTime,
  PcoSundayPlan,
  PcoSundayPositionCounts,
  PcoSundayResult,
  PcoSundayStatus,
  PcoSundayTeam,
} from "@/lib/missio/serve-join/pco-services";
import type {
  PcoRosterBlockout,
  PcoRosterMember,
  PcoRosterStatus,
  PcoSundayRoster,
  PcoSundayRosterStatus,
  RosterTeam,
} from "@/lib/missio/serve-join/pco-roster";
import { serveTeamLabel } from "@/lib/missio/serve-teams";

export type {
  PcoPublicTeamKey,
  PcoServiceTime,
  PcoSundayPlan,
  PcoSundayPositionCounts,
  PcoSundayResult,
  PcoSundayStatus,
  PcoSundayTeam,
  PcoRosterBlockout,
  PcoRosterMember,
  PcoRosterStatus,
  PcoSundayRoster,
  PcoSundayRosterStatus,
  RosterTeam,
};

/** @deprecated Use PcoServiceTime. */
export type PcoSundayServiceTime = PcoServiceTime;
/** @deprecated Use PcoRosterStatus. */
export type PcoRosterMemberStatus = PcoRosterStatus;

export type TeamFillState = "full" | "short" | "unfilled" | "pending" | "empty";

/** confirmed of slots. Declined does not count as filled. */
export function filledCount(team: Pick<PcoSundayTeam, "confirmed">): number {
  return team.confirmed;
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

export function memberStatusLabel(status: PcoRosterStatus): string {
  switch (status) {
    case "confirmed":
      return "Confirmed";
    case "pending":
      return "Pending";
    case "declined":
      return "Declined";
    case "not_scheduled":
      return "Not on this Sunday";
    default:
      return "Unknown";
  }
}

/**
 * Public form key for ?team= on /serve/missio/join.
 * Uses Backend's publicKey field; no name mapping.
 */
export function publicTeamKey(team: { publicKey?: PcoPublicTeamKey | null }): PcoPublicTeamKey | null {
  return team.publicKey ?? null;
}

export function joinHref(publicKey: string): string {
  return `/serve/missio/join?team=${encodeURIComponent(publicKey)}`;
}

export function teamHref(pcoTeamId: string, planId?: string | null): string {
  const base = `/missio/sundays/team/${encodeURIComponent(pcoTeamId)}`;
  return planId ? `${base}?plan=${encodeURIComponent(planId)}` : base;
}

/** Display title: Setup uses the public-form wording; everyone else uses the PCO name. */
export function teamDisplayName(team: { name: string; hubTeamId: string | null; publicKey?: PcoPublicTeamKey | null }): string {
  if (team.hubTeamId === "setup-and-set-down" || team.publicKey === "setup") return "Setup and set down";
  return team.name;
}

/** Map a Backend publicKey or a stored serve-team id (or a short alias) to the form id. */
const TEAM_QUERY_ALIASES: Record<string, string> = {
  tech: "tech-team",
  "tech-team": "tech-team",
  hospitality: "hospitality",
  intercession: "intercession",
  ushers: "welcoming",
  welcoming: "welcoming",
  "kids-church": "kids-church",
  "kids-ministry": "kids-church",
  setup: "setup-and-set-down",
  "setup-and-set-down": "setup-and-set-down",
};

export function formTeamIdFromPublicKey(key: string | null | undefined): string | null {
  if (!key) return null;
  return TEAM_QUERY_ALIASES[key.trim().toLowerCase()] ?? null;
}

export function teamPublicSubtitle(team: {
  name: string;
  hubTeamId: string | null;
  isPublic: boolean;
  publicKey?: PcoPublicTeamKey | null;
}): string | null {
  if (!team.isPublic) return "Invite-only · not on the public form";
  const key = publicTeamKey(team);
  if (!key) return "Public team";
  const formLabel = serveTeamLabel(formTeamIdFromPublicKey(key) ?? key);
  if (formLabel === teamDisplayName(team) || formLabel === team.name) return "Public team";
  return `Public form: ${formLabel}`;
}

/**
 * Resolve ?team= to a known public form id. Accepts Backend publicKey values
 * (tech, ushers, setup, …) and the stored ids. Unknown values are ignored.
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

/** Accept only a complete +E.164 value. Raw PCO text is never rewritten here. */
const E164 = /^\+[1-9]\d{7,14}$/;

export function parseE164(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return E164.test(trimmed) ? trimmed : null;
}

/**
 * Link builders take Backend's phoneE164 only (never the display `phone`).
 * The +E.164 regex is defence in depth: a non-matching value yields no href.
 */
export function intlPhoneDigits(phoneE164: string | null | undefined): string | null {
  const e164 = parseE164(phoneE164);
  return e164 ? e164.replace(/^\+/, "") : null;
}

export function telHref(phoneE164: string | null | undefined): string | null {
  const e164 = parseE164(phoneE164);
  return e164 ? `tel:${e164}` : null;
}

export function whatsappHref(phoneE164: string | null | undefined): string | null {
  const digits = intlPhoneDigits(phoneE164);
  return digits ? `https://wa.me/${digits}` : null;
}

/**
 * mailto:${encodeURIComponent(local)}@${encodeURIComponent(domain)} so @ is
 * kept. Addresses with ?, & or a comma are rejected so a PCO value can't
 * inject cc/subject or extra recipients.
 */
export function mailtoHref(email: string | null | undefined): string | null {
  const value = email?.trim();
  if (!value || !value.includes("@") || /[?&,]/.test(value)) return null;
  const at = value.lastIndexOf("@");
  if (at <= 0 || at === value.length - 1) return null;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (!local || !domain) return null;
  return `mailto:${encodeURIComponent(local)}@${encodeURIComponent(domain)}`;
}

/**
 * Who may see volunteer phone and email on the Sundays roster, and the Call /
 * WhatsApp / Email actions. Jack (30 Nov 2026): pastors and team leaders.
 * Coaches and house church leaders cannot open the roster, so they are not
 * on this list.
 */
export const MISSIO_CONTACT_ROLES = ["pastor", "team_leader"] as const;

export function canViewMissioContacts(role: string | readonly string[] | null | undefined): boolean {
  if (role == null) return false;
  const roles = typeof role === "string" ? [role] : [...role];
  return roles.some((item) => (MISSIO_CONTACT_ROLES as readonly string[]).includes(item));
}

/**
 * Who may open /missio/sundays/team/[teamId]. Matches Backend's
 * MISSIO_SUNDAY_ROSTER_ROLES (pastor and team_leader). Coaches and house
 * church leaders can still see the Sundays overview (counts only) but must
 * not be linked to the roster page, which would 403.
 */
export const MISSIO_SUNDAY_ROSTER_OPEN_ROLES = ["pastor", "team_leader"] as const;

export function canOpenSundayRoster(role: string | readonly string[] | null | undefined): boolean {
  if (role == null) return false;
  const roles = typeof role === "string" ? [role] : [...role];
  return roles.some((item) => (MISSIO_SUNDAY_ROSTER_OPEN_ROLES as readonly string[]).includes(item));
}

/**
 * Viewer passed into the Sundays board so a later change can narrow which
 * teams a team_leader sees. Today every caller gets every team.
 */
export type SundayTeamsViewer = {
  roles?: readonly string[] | null;
  /** Hub missio_teams ids this person leads. Unused today. */
  ledTeamIds?: readonly string[] | null;
};

/**
 * Teams shown on the Sundays board for this viewer.
 *
 * Returns every team, including for team_leader. Jack confirmed at 23:01 SAST
 * on 30 Nov 2026 that team leaders see all teams for now. A later change can
 * narrow team_leader to `viewer.ledTeamIds`.
 */
export function filterSundayTeamsForViewer<T>(teams: readonly T[], viewer?: SundayTeamsViewer | null): T[] {
  void viewer;
  return [...teams];
}

/** The team page 404s when the flag is off or the team is missing. */
export function sundayTeamNotFound(
  enabled: boolean,
  rosterStatus?: "not_found" | string | null
): boolean {
  return !enabled || rosterStatus === "not_found";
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

export function formatServiceTimes(times: readonly PcoServiceTime[] | null | undefined): string | null {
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

/** Generic copy for every board or roster status. Never include server text. */
export function sundayStatusCopy(
  status: PcoSundayStatus | PcoSundayRosterStatus
): { title: string; body: string; body2?: string } {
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
        body: "Planning Center didn’t respond. Try again in a few minutes.",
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
        body: "Planning Center didn’t respond. Try again in a few minutes.",
      };
  }
}

export const ROSTER_MEMBER_STATUS_ORDER: PcoRosterStatus[] = [
  "confirmed",
  "pending",
  "declined",
  "not_scheduled",
];

export function groupMembersByStatus(
  members: readonly PcoRosterMember[]
): Array<{ status: PcoRosterStatus; members: PcoRosterMember[] }> {
  return ROSTER_MEMBER_STATUS_ORDER.map((status) => ({
    status,
    members: members.filter((member) => member.selectedPlan.status === status),
  })).filter((group) => group.members.length > 0);
}
