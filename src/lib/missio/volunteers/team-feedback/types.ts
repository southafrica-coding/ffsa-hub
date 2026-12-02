/**
 * Shapes for the Team feedback panel, parsed from Backend's
 * GET /api/missio/sundays/feedback-entries (CONTRACT.md, #834).
 * Plain data, safe on the client and the server.
 */

/** One submitted note, newest first within a team. The same person can appear more than once. */
export type TeamFeedbackEntry = {
  id: string | null;
  source: "invite" | "open_link" | null;
  /** Invite: Planning Center name read live (null if PCO was down). Open link: what they typed. */
  submitterName: string | null;
  position: string | null;
  /** 1–5, or null when skipped. */
  rating: number | null;
  details: string | null;
  wentWell: string | null;
  improve: string | null;
  issues: string | null;
  celebrateFollowup: string | null;
  submittedAt: string | null;
};

/** A personal invite that hasn't been answered yet. */
export type PendingInvite = {
  status: "pending" | "sent" | "reminded";
  position: string | null;
  name: string | null;
};

export type FeedbackTeam = {
  /** Stable group key: the team key, or "pco:<id>" for an unmapped PCO-only team. */
  key: string;
  /** One of the 9 team keys, or null (an unmapped team can't be reminded). */
  teamKey: string | null;
  displayName: string;
  answered: boolean;
  entries: TeamFeedbackEntry[];
  pending: PendingInvite[];
  lastRemindedAt: string | null;
  nextAllowedAt: string | null;
};

export type FeedbackSunday = {
  serviceDate: string;
  serviceDateLabel: string;
  teams: FeedbackTeam[];
};

export type FeedbackRange = { from: string; to: string };
