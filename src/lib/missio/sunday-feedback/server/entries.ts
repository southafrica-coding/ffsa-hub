import { SUNDAY_FEEDBACK_TEAM_KINDS, teamCopy, type SundayFeedbackTeamKind } from "../teams";
import { teamKeyForFeedback } from "../team-key";
import { storedTeamName } from "./team-name";
import type { FeedbackRow, InviteRow, InviteStatus, OpenLinkFeedbackRow, ReminderRow } from "./store";

/** One reminder per team per Sunday every 6 hours. */
export const REMIND_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/**
 * The read model behind GET /api/missio/sundays/feedback-entries: invite notes
 * (WhatsApp personal links) and open-link notes, merged and grouped by Sunday
 * then team. Pure; the loader (entries-load.ts) adds the Planning Center
 * names, which are read live and never stored.
 */

export type EntrySource = "invite" | "open_link";

export type FeedbackEntry = {
  id: string;
  serviceDate: string;
  /** One of the 9 team keys, or null for a PCO-only team we can't map. */
  teamKey: SundayFeedbackTeamKind | null;
  /** The Missio display name for a mapped team, else the stored PCO team name. */
  displayName: string;
  source: EntrySource;
  /** invite: the Planning Center name (null if PCO couldn't be read). open_link: what the person typed. */
  submitterName: string | null;
  /** invite: the PCO position (e.g. "Lead"). open_link: null. */
  position: string | null;
  /** 1–5, or null when skipped (open link only). */
  overall: number | null;
  /** The "Anything you want the pastors to know?" answer, or null. */
  details: string | null;
  /** Invite notes only; null on open-link entries. */
  wentWell: string | null;
  improve: string | null;
  issues: string | null;
  celebrateFollowup: string | null;
  submittedAt: string;
};

export type PendingInvite = {
  inviteId: string;
  /** pending = not sent yet, sent = waiting, reminded. Expired and cancelled are only counted. */
  status: Extract<InviteStatus, "pending" | "sent" | "reminded">;
  position: string | null;
  name: string | null;
};

export type TeamCounts = {
  entries: number;
  invite: number;
  openLink: number;
  pending: number;
  /** Mean of the non-null overall ratings, one decimal, or null when there are none. */
  averageOverall: number | null;
};

export type FeedbackTeamGroup = {
  /** Stable group key: the team key, or "pco:<pcoTeamId>" for an unmapped PCO-only team. */
  key: string;
  teamKey: SundayFeedbackTeamKind | null;
  displayName: string;
  /** True when this team has at least one entry (either source) for this Sunday. */
  answered: boolean;
  /** Newest finished reminder for this team and Sunday (ISO), or null. */
  lastRemindedAt: string | null;
  /** When the next reminder is allowed (lastRemindedAt + 6 h), or null when one can be sent now. */
  nextAllowedAt: string | null;
  counts: TeamCounts;
  entries: FeedbackEntry[];
  pending: PendingInvite[];
};

export type SundayCounts = {
  entries: number;
  invite: number;
  openLink: number;
  pending: number;
  /** Invites that expired or were cancelled without an answer. */
  closed: number;
  teams: number;
};

export type FeedbackSunday = {
  serviceDate: string;
  serviceDateLabel: string;
  counts: SundayCounts;
  teams: FeedbackTeamGroup[];
};

export type FeedbackEntriesResult = {
  range: { from: string; to: string };
  /** Newest Sunday first: every Sunday in the range (all nine teams each), plus any other date that has data. */
  sundays: FeedbackSunday[];
  /** True when Planning Center names couldn't be read for invite notes. */
  namesPartial: boolean;
};

const ORDER = new Map<string, number>(SUNDAY_FEEDBACK_TEAM_KINDS.map((kind, index) => [kind, index]));

export function asRating(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

export function detailsOf(answers: unknown): string | null {
  if (!answers || typeof answers !== "object") return null;
  const value = (answers as Record<string, unknown>).details;
  return typeof value === "string" && value.trim() ? value : null;
}

function inviteTeam(invite: InviteRow): { key: string; teamKey: SundayFeedbackTeamKind | null; teamName: string } {
  const stored = storedTeamName(invite.team_name);
  const teamKey = teamKeyForFeedback({ hub_team_id: invite.hub_team_id, team_name: stored });
  if (teamKey) return { key: teamKey, teamKey, teamName: teamCopy(teamKey).displayName };
  return { key: `pco:${invite.pco_team_id}`, teamKey: null, teamName: stored ?? "Team" };
}

function isTeamKind(value: string): value is SundayFeedbackTeamKind {
  return ORDER.has(value);
}

/** "Sunday 29 November", kept local so this file stays pure. */
function label(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(utc);
  const rest = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(utc);
  return `${weekday} ${rest}`;
}

/** Every Sunday from..to (inclusive), at most 14. */
function sundaysInRange(from: string, to: string): string[] {
  const out: string[] = [];
  const [y, m, d] = from.split("-").map(Number);
  const cursor = new Date(Date.UTC(y!, m! - 1, d!));
  while (cursor.getUTCDay() !== 0) cursor.setUTCDate(cursor.getUTCDate() + 1);
  while (out.length < 14) {
    const iso = cursor.toISOString().slice(0, 10);
    if (iso > to) break;
    out.push(iso);
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  return out;
}

export function buildFeedbackEntries(input: {
  from: string;
  to: string;
  invites: readonly InviteRow[];
  feedback: readonly FeedbackRow[];
  openLink: readonly OpenLinkFeedbackRow[];
  reminders?: readonly ReminderRow[];
  now?: Date;
  personNames: ReadonlyMap<string, string | null>;
  namesPartial: boolean;
}): FeedbackEntriesResult {
  const bySunday = new Map<string, Map<string, FeedbackTeamGroup>>();
  const closedBySunday = new Map<string, number>();

  // Every Sunday in the range gets all nine teams, so the UI can show who
  // hasn't answered (and offer a reminder) even when nothing has come in.
  for (const date of sundaysInRange(input.from, input.to)) {
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) group(date, kind, kind, teamCopy(kind).displayName);
  }

  function group(date: string, key: string, teamKey: SundayFeedbackTeamKind | null, teamName: string) {
    const sunday = bySunday.get(date) ?? new Map<string, FeedbackTeamGroup>();
    bySunday.set(date, sunday);
    let g = sunday.get(key);
    if (!g) {
      g = {
        key,
        teamKey,
        displayName: teamName,
        answered: false,
        lastRemindedAt: null,
        nextAllowedAt: null,
        counts: { entries: 0, invite: 0, openLink: 0, pending: 0, averageOverall: null },
        entries: [],
        pending: [],
      };
      sunday.set(key, g);
    }
    return g;
  }

  const noteByInvite = new Map(input.feedback.map((row) => [row.invite_id, row]));

  for (const invite of input.invites) {
    const team = inviteTeam(invite);
    const note = noteByInvite.get(invite.id);
    if (note) {
      const g = group(invite.service_date, team.key, team.teamKey, team.teamName);
      g.entries.push({
        id: note.id,
        serviceDate: invite.service_date,
        teamKey: team.teamKey,
        displayName: team.teamName,
        source: "invite",
        submitterName: input.personNames.get(invite.pco_person_id) ?? null,
        position: invite.position,
        overall: asRating(note.rating),
        details: detailsOf(note.team_answers),
        wentWell: note.went_well ?? null,
        improve: note.improve ?? null,
        issues: note.issues ?? null,
        celebrateFollowup: note.celebrate_followup ?? null,
        submittedAt: note.submitted_at,
      });
    } else if (invite.status === "pending" || invite.status === "sent" || invite.status === "reminded") {
      group(invite.service_date, team.key, team.teamKey, team.teamName).pending.push({
        inviteId: invite.id,
        status: invite.status,
        position: invite.position,
        name: input.personNames.get(invite.pco_person_id) ?? null,
      });
    } else if (invite.status === "expired" || invite.status === "cancelled") {
      group(invite.service_date, team.key, team.teamKey, team.teamName);
      closedBySunday.set(invite.service_date, (closedBySunday.get(invite.service_date) ?? 0) + 1);
    }
  }

  for (const row of input.openLink) {
    // team_kind has a CHECK in 475; a value we don't know is dropped, never shown.
    if (!isTeamKind(row.team_kind)) continue;
    const g = group(row.service_date, row.team_kind, row.team_kind, teamCopy(row.team_kind).displayName);
    g.entries.push({
      id: row.id,
      serviceDate: row.service_date,
      teamKey: row.team_kind,
      displayName: g.displayName,
      source: "open_link",
      submitterName: row.submitter_name,
      position: null,
      overall: asRating(row.rating),
      details: detailsOf(row.team_answers),
      wentWell: null,
      improve: null,
      issues: null,
      celebrateFollowup: null,
      submittedAt: row.submitted_at,
    });
  }

  const nowMs = (input.now ?? new Date()).getTime();
  for (const reminder of input.reminders ?? []) {
    // A claim whose send hasn't finished (no channels) isn't a reminder yet.
    if (reminder.channels.length === 0) continue;
    const g = bySunday.get(reminder.service_date)?.get(reminder.team_kind);
    if (!g) continue;
    if (!g.lastRemindedAt || reminder.reminded_at > g.lastRemindedAt) g.lastRemindedAt = reminder.reminded_at;
  }
  for (const teams of bySunday.values()) {
    for (const g of teams.values()) {
      if (!g.lastRemindedAt) continue;
      const next = Date.parse(g.lastRemindedAt) + REMIND_COOLDOWN_MS;
      g.nextAllowedAt = next > nowMs ? new Date(next).toISOString() : null;
    }
  }

  const sundays: FeedbackSunday[] = [];
  for (const [serviceDate, teams] of bySunday) {
    const groups = [...teams.values()];
    for (const g of groups) {
      // Every entry is kept (open-link notes are append-only): newest first.
      g.entries.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || b.id.localeCompare(a.id));
      g.pending.sort((a, b) => (a.name ?? "~").localeCompare(b.name ?? "~") || a.inviteId.localeCompare(b.inviteId));
      const ratings = g.entries.map((e) => e.overall).filter((n): n is number => n != null);
      g.answered = g.entries.length > 0;
      g.counts = {
        entries: g.entries.length,
        invite: g.entries.filter((e) => e.source === "invite").length,
        openLink: g.entries.filter((e) => e.source === "open_link").length,
        pending: g.pending.length,
        averageOverall: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
      };
    }
    // The nine teams in their canonical order, then unmapped PCO-only teams by name.
    groups.sort((a, b) => {
      const ra = a.teamKey ? ORDER.get(a.teamKey)! : 1000;
      const rb = b.teamKey ? ORDER.get(b.teamKey)! : 1000;
      return ra - rb || a.displayName.localeCompare(b.displayName) || a.key.localeCompare(b.key);
    });
    sundays.push({
      serviceDate,
      serviceDateLabel: label(serviceDate),
      counts: {
        entries: groups.reduce((n, g) => n + g.counts.entries, 0),
        invite: groups.reduce((n, g) => n + g.counts.invite, 0),
        openLink: groups.reduce((n, g) => n + g.counts.openLink, 0),
        pending: groups.reduce((n, g) => n + g.counts.pending, 0),
        closed: closedBySunday.get(serviceDate) ?? 0,
        teams: groups.length,
      },
      teams: groups,
    });
  }
  sundays.sort((a, b) => b.serviceDate.localeCompare(a.serviceDate));

  return { range: { from: input.from, to: input.to }, sundays, namesPartial: input.namesPartial };
}
