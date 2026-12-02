/**
 * Shapes for the Volunteers → Team feedback tab. Plain data, safe on the
 * client and the server. Fields come from 472 (missio_sunday_feedback,
 * missio_sunday_feedback_invites) and 475 (open-link rows).
 */

/** One submitted note. Open-link rows carry the typed name; invite rows do not. */
export type TeamFeedbackEntry = {
  position: string | null;
  submitterName: string | null;
  rating: number | null;
  wentWell: string | null;
  improve: string | null;
  issues: string | null;
  celebrateFollowup: string | null;
  teamAnswers: Record<string, unknown>;
  submittedAt: string | null;
};

/** One team for the selected Sunday, from Backend's read GET. */
export type WeekTeam = {
  teamKey: string;
  displayName: string;
  answered: boolean;
  entries: TeamFeedbackEntry[];
  lastRemindedAt: string | null;
  nextAllowedAt: string | null;
};

export type HistoryTeam = {
  teamKey: string;
  displayName: string;
  entries: TeamFeedbackEntry[];
};

export type HistorySunday = {
  serviceDate: string;
  serviceDateLabel: string;
  teams: HistoryTeam[];
};

export type TeamFeedbackHistory = { status: "ok"; sundays: HistorySunday[] } | { status: "error" };

/** What the Volunteers page needs for the tab. Null means the tab is hidden. */
export type TeamFeedbackPageData = {
  serviceDate: string;
  serviceDateLabel: string;
  history: TeamFeedbackHistory;
};
