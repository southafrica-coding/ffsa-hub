import { storedTeamName } from "./team-name";
import type { FeedbackRow, InviteRow, InviteStatus } from "./store";

/**
 * The pastors' summary for one Sunday: per team, every submitted note and
 * everyone still missing. Pure; the loader (summary-load.ts) adds team names
 * and lead names from live Planning Center reads, which are never stored.
 */

export type SummaryCounts = {
  teams: number;
  invited: number;
  submitted: number;
  missing: number;
};

export type SummaryNote = {
  inviteId: string;
  name: string | null;
  position: string | null;
  rating: number;
  wentWell: string;
  improve: string;
  issues: string | null;
  celebrateFollowup: string | null;
  teamAnswers: Record<string, unknown>;
  submittedAt: string;
};

export type SummaryMissing = {
  inviteId: string;
  name: string | null;
  position: string | null;
  /** pending = never reached them (no phone, opted out check failed, send failed). */
  status: Exclude<InviteStatus, "submitted">;
};

export type SummaryTeam = {
  pcoTeamId: string;
  hubTeamId: string | null;
  name: string | null;
  notes: SummaryNote[];
  missing: SummaryMissing[];
};

export type SundayFeedbackSummary = {
  serviceDate: string;
  serviceDateLabel: string;
  counts: SummaryCounts;
  teams: SummaryTeam[];
  /** True when team or lead names couldn't be read from Planning Center. */
  namesPartial: boolean;
};

/** A lead has replied when their feedback row exists (or the invite says submitted). */
function answered(invite: InviteRow, byInvite: Map<string, FeedbackRow>): boolean {
  return byInvite.has(invite.id) || invite.status === "submitted";
}

export function summaryCounts(invites: readonly InviteRow[], feedback: readonly FeedbackRow[]): SummaryCounts {
  const byInvite = new Map(feedback.map((row) => [row.invite_id, row]));
  const submitted = invites.filter((invite) => answered(invite, byInvite)).length;
  return {
    teams: new Set(invites.map((invite) => invite.pco_team_id)).size,
    invited: invites.length,
    submitted,
    missing: invites.length - submitted,
  };
}

export function buildSundayFeedbackSummary(input: {
  serviceDate: string;
  serviceDateLabel: string;
  invites: readonly InviteRow[];
  feedback: readonly FeedbackRow[];
  personNames: ReadonlyMap<string, string | null>;
  namesPartial: boolean;
}): SundayFeedbackSummary {
  const byInvite = new Map(input.feedback.map((row) => [row.invite_id, row]));
  const teams = new Map<string, SummaryTeam>();
  for (const invite of input.invites) {
    let team = teams.get(invite.pco_team_id);
    if (!team) {
      team = {
        pcoTeamId: invite.pco_team_id,
        hubTeamId: invite.hub_team_id,
        // invites.team_name (472), stored at send time: no 460 team-map read.
        name: storedTeamName(invite.team_name),
        notes: [],
        missing: [],
      };
      teams.set(invite.pco_team_id, team);
    }
    const name = input.personNames.get(invite.pco_person_id) ?? null;
    const note = byInvite.get(invite.id);
    if (note) {
      team.notes.push({
        inviteId: invite.id,
        name,
        position: invite.position,
        rating: note.rating,
        wentWell: note.went_well,
        improve: note.improve,
        issues: note.issues,
        celebrateFollowup: note.celebrate_followup,
        teamAnswers: note.team_answers ?? {},
        submittedAt: note.submitted_at,
      });
    } else if (invite.status !== "submitted") {
      team.missing.push({ inviteId: invite.id, name, position: invite.position, status: invite.status });
    }
  }
  const sorted = [...teams.values()].sort(
    (a, b) => (a.name ?? "~").localeCompare(b.name ?? "~") || a.pcoTeamId.localeCompare(b.pcoTeamId)
  );
  for (const team of sorted) {
    team.notes.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
    team.missing.sort((a, b) => (a.name ?? "~").localeCompare(b.name ?? "~"));
  }
  return {
    serviceDate: input.serviceDate,
    serviceDateLabel: input.serviceDateLabel,
    counts: summaryCounts(input.invites, input.feedback),
    teams: sorted,
    namesPartial: input.namesPartial,
  };
}
