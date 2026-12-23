// L10 v2 (Wave 2): Rock milestones and Cascading Messages. Hub Data's L10 v2
// migration is 535 (supabase/migrations/535_l10_v2_milestones_cascading.sql on
// hub-data/departments-534-537-schema; the plan called it 523). These row types
// are declared here, not taken from lib/departments/db.types.ts, so the API
// type-checks before and after 535's generated types land. Queries use the
// table names as strings, the same way the rest of lib/l10 does.

/** L10 v2 tables (535). */
export const L10_V2_TABLES = {
  rock_milestones: "l10_rock_milestones",
  cascading_messages: "l10_cascading_messages",
} as const;

/** public.l10_rock_milestones (535). */
export type L10RockMilestone = {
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
};

/** public.l10_cascading_messages (535). target_department_id null = base-wide. */
export type L10CascadingMessage = {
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
};

export const L10_V2_COLUMNS = {
  rock_milestones: "id, rock_id, title, due_on, done, done_at, sort_order, created_by, created_at, updated_at",
  cascading_messages:
    "id, meeting_id, from_team_id, target_department_id, message, created_by, acknowledged_at, acknowledged_by, created_at, updated_at",
} as const;

/** API code: the L10 v2 tables (535) are not in the database yet (503). */
export const L10_V2_SCHEMA_PENDING = "l10_v2_schema_pending" as const;

export const L10_MILESTONE_TITLE_MAX = 200;
export const L10_CASCADING_MESSAGE_MAX = 2000;
export const L10_CASCADING_BATCH_MAX = 20;

export const SCORECARD_WEEKS_DEFAULT = 13;
export const SCORECARD_WEEKS_MIN = 1;
export const SCORECARD_WEEKS_MAX = 26;

export const HISTORY_LIMIT_DEFAULT = 20;
export const HISTORY_LIMIT_MAX = 100;
