// L10 v2 UI types matching the frozen PR #901 API contract (hub-backend/l10-v2-api).
// Field names match the server responses verbatim so UI and API never drift.

import type { L10Access } from "@/lib/l10/access";
import type { L10GoalDirection, L10MeasurableUnit, L10RockStatus } from "./types";

export const L10_V2_SCHEMA_PENDING = "l10_v2_schema_pending" as const;

export const L10_MILESTONE_TITLE_MAX = 200;
export const L10_CASCADING_MESSAGE_MAX = 2000;

export type ScorecardStatus = "on_track" | "off_track" | "missing" | "no_goal";
export type ScorecardTrend = "up" | "down" | "flat" | null;

export interface L10V2Person {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  preferred_name?: string | null;
}

export interface L10V2TeamRef {
  id: string;
  slug: string;
  name: string;
}

// ── 13-week rolling Scorecard history ──────────────────────

export interface ScorecardHistoryEntry {
  week_start: string;
  value: number | null;
  goal: number | null;
  status: ScorecardStatus;
  note: string | null;
  entered_by: string | null;
}

export interface ScorecardHistoryMeasurable {
  id: string;
  title: string;
  unit: L10MeasurableUnit;
  goal_value: number | null;
  goal_direction: L10GoalDirection;
  is_active: boolean;
  owner: { id: string; name: string | null; user: L10V2Person | null } | null;
  entries: ScorecardHistoryEntry[];
  sparkline: (number | null)[];
  current: ScorecardHistoryEntry;
  stats: {
    entered_count: number;
    on_track_count: number;
    off_track_count: number;
    hit_rate_percent: number | null;
    average: number | null;
    trend: ScorecardTrend;
    change: number | null;
  };
}

export interface ScorecardHistoryResponse {
  team: L10V2TeamRef;
  access: L10Access;
  weeks_count: number;
  weeks: string[];
  current_week: string;
  measurables: ScorecardHistoryMeasurable[];
}

// ── Rock milestones ────────────────────────────────────────

export interface L10RockMilestone {
  id: string;
  rock_id: string;
  title: string;
  due_on: string | null;
  done: boolean;
  done_at: string | null;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MilestoneProgress {
  completedCount: number;
  totalCount: number;
  percentComplete: number;
}

export interface L10V2TeamRock {
  id: string;
  team_id: string;
  quarter: string;
  title: string;
  owner_user_id: string | null;
  status: L10RockStatus | string;
  due_on: string | null;
}

export interface RockWithMilestones {
  rock: L10V2TeamRock;
  milestones: L10RockMilestone[];
  progress: MilestoneProgress;
}

export interface TeamRockMilestonesResponse {
  quarter: string | null;
  rocks: RockWithMilestones[];
  access: L10Access;
}

export interface SingleRockMilestonesResponse {
  rock: L10V2TeamRock;
  milestones: L10RockMilestone[];
  progress: MilestoneProgress;
  access: L10Access;
}

export interface MilestoneMutationResponse {
  success: true;
  milestone: L10RockMilestone;
  progress: MilestoneProgress;
}

export interface MilestoneDeleteResponse {
  success: true;
  progress: MilestoneProgress;
}

export interface NewMilestoneInput {
  title: string;
  due_on?: string | null;
  done?: boolean;
  sort_order?: number;
}

export interface MilestonePatchInput {
  title?: string;
  due_on?: string | null;
  done?: boolean;
  sort_order?: number;
}

// ── Cascading messages ─────────────────────────────────────

export interface CascadingMessageView {
  id: string;
  meeting_id: string;
  from_team_id: string;
  target_department_id: string | null;
  message: string;
  created_by: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
  updated_at: string;
  base_wide: boolean;
  target_department: { id: string; slug: string; name: string } | null;
  from_team: { id: string; slug: string; name: string; department_id: string } | null;
  meeting: { id: string; started_at: string; ended_at: string | null } | null;
}

export interface MeetingCascadingMessagesResponse {
  meeting: { id: string; team_id: string; started_at: string; ended_at: string | null };
  cascading_messages: CascadingMessageView[];
  access: L10Access;
}

export interface DepartmentCascadingMessagesResponse {
  department: { id: string; slug: string };
  cascading_messages: CascadingMessageView[];
}

export interface CascadingMessageCreateInput {
  target_department_id: string | null;
  message: string;
}

export interface CascadingMessageCreateResponse {
  success: true;
  cascading_messages: CascadingMessageView[];
}

// ── Meeting history & stats ────────────────────────────────

export interface MeetingHistoryItem {
  id: string;
  team_id: string;
  started_at: string;
  ended_at: string;
  duration_minutes: number | null;
  facilitator_id: string | null;
  notes: string | null;
  attendee_count: number;
  rating_count: number;
  average_rating: number | null;
  todos: { total: number; completed: number; completion_percent: number | null };
  issues_solved_count: number;
  issues_raised_count: number;
  cascading_message_count: number | null;
}

export interface MeetingHistorySummary {
  meetings_counted: number;
  average_rating: number | null;
  rating_count: number;
  todo_completion_percent: number | null;
  todos_total: number;
  todos_completed: number;
  issues_solved: number;
  cascading_messages: number | null;
}

export interface MeetingHistoryResponse {
  team: L10V2TeamRef;
  access: L10Access;
  meetings: MeetingHistoryItem[];
  summary: MeetingHistorySummary;
  pagination: {
    limit: number;
    next_cursor: string | null;
    has_more: boolean;
    offset: number | null;
    total: number;
  };
  cascading_available: boolean;
}

export interface DepartmentTargetOption {
  id: string;
  slug: string;
  name: string;
}
