-- Rollback 535_l10_v2_milestones_cascading.sql
DROP INDEX IF EXISTS public.l10_todos_team_created_done_idx;
DROP INDEX IF EXISTS public.l10_meeting_attendees_team_meeting_rating_idx;
DROP INDEX IF EXISTS public.l10_meetings_team_ended_idx;
DROP INDEX IF EXISTS public.l10_measurable_values_team_week_desc_idx;

DROP TABLE IF EXISTS public.l10_cascading_messages;
DROP TABLE IF EXISTS public.l10_rock_milestones;

DROP FUNCTION IF EXISTS public.l10_cascading_messages_update_guard();
DROP FUNCTION IF EXISTS public.l10_set_created_by();
DROP FUNCTION IF EXISTS public.l10_can_write_rock(uuid);
DROP FUNCTION IF EXISTS public.l10_can_read_rock(uuid);
