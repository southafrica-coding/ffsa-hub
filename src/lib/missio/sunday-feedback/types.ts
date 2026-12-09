import type { MissioSundayFeedbackInviteStatus, MissioSundayFeedbackRow } from "@/lib/missio/db-types";
import type { SundayFeedbackTeamKind } from "./teams";

export type FormViewStatus = "ok" | "submitted" | "expired" | "invalid";

export type SundayFeedbackInviteView = {
  serviceDate: string;
  serviceDateLabel: string;
  hubTeamId: string | null;
  pcoTeamId: string;
  pcoTeamName: string | null;
  position: string | null;
  teamKind: SundayFeedbackTeamKind | null;
  teamLabel: string;
  thanksName: string;
  chip: string;
  status: MissioSundayFeedbackInviteStatus;
  expiresAt: string | null;
};

export type SundayFeedbackExisting = {
  rating: number;
  wentWell: string;
  improve: string;
  issues: string;
  personName: string;
  personNote: string;
  teamAnswers: Record<string, string>;
  submittedAt: string;
};

export type SundayFeedbackFormView =
  | { status: "invalid" }
  | { status: "expired"; invite?: SundayFeedbackInviteView }
  | { status: "ok"; invite: SundayFeedbackInviteView; existing: SundayFeedbackExisting | null }
  | { status: "submitted"; invite: SundayFeedbackInviteView; existing: SundayFeedbackExisting };

export type DebriefInviteState = "submitted" | "sent" | "missing";

export type DebriefNote = {
  inviteId: string;
  position: string | null;
  state: DebriefInviteState;
  rating: number | null;
  wentWell: string | null;
  improve: string | null;
  issues: string | null;
  celebrateFollowup: string | null;
  teamAnswers: Record<string, unknown>;
};

export type DebriefTeam = {
  key: string;
  label: string;
  kind: SundayFeedbackTeamKind | null;
  notes: DebriefNote[];
};

export type SundayDebriefView = {
  serviceDate: string;
  serviceDateLabel: string;
  teams: DebriefTeam[];
};

export type FeedbackRow = Pick<
  MissioSundayFeedbackRow,
  | "id"
  | "invite_id"
  | "rating"
  | "went_well"
  | "improve"
  | "issues"
  | "celebrate_followup"
  | "team_answers"
  | "submitted_at"
>;
