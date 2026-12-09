-- Rollback for 458_tighten_open_rls.sql
--
-- Drops the scoped policies and the two helpers 458 added, and recreates
-- the eight open policies exactly as they were on prod (pg_policies
-- captured 2026-11-30; names, PERMISSIVE, roles, command and expressions
-- are verbatim). Idempotent: safe to run more than once, and safe on a
-- database where 458 was never applied.
--
-- WARNING: running this rollback reopens slack_settings (including
-- bot_token_ref) to every signed-in user, Store buyers included, so whoever
-- rolls back must re-tighten slack_settings right away (re-run section 1 of
-- 458, or at least the slack_settings_admin_read policy). It also reopens
-- the other seven tables as they were before 458.

-- consent_agreements
DROP POLICY IF EXISTS "Hub users can read consent agreements" ON public.consent_agreements;
DROP POLICY IF EXISTS "Anyone can read consent agreements" ON public.consent_agreements;
CREATE POLICY "Anyone can read consent agreements" ON public.consent_agreements
  AS PERMISSIVE FOR SELECT TO public
  USING (true);

-- consent_records
DROP POLICY IF EXISTS "Users can insert own consent records" ON public.consent_records;
DROP POLICY IF EXISTS "Anyone can insert consent records" ON public.consent_records;
CREATE POLICY "Anyone can insert consent records" ON public.consent_records
  AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (true);

-- event_feedback_forms
DROP POLICY IF EXISTS "Event staff can read feedback forms" ON public.event_feedback_forms;
DROP POLICY IF EXISTS "Open feedback forms readable by anyone" ON public.event_feedback_forms;
CREATE POLICY "Open feedback forms readable by anyone" ON public.event_feedback_forms
  AS PERMISSIVE FOR SELECT TO public
  USING (((status = 'open'::text) OR (( SELECT (is_admin() OR has_role('events_admin'::text) OR has_event_permission('events.view'::text, NULL::uuid) OR has_event_permission('events.create'::text, NULL::uuid))) OR (event_id IN ( SELECT permitted_event_ids('events.view'::text) AS permitted_event_ids)) OR (event_id IN ( SELECT permitted_event_ids('events.create'::text) AS permitted_event_ids)))));

-- forms
DROP POLICY IF EXISTS "Staff and Missio house roles can read forms" ON public.forms;
DROP POLICY IF EXISTS "Active forms readable by anyone" ON public.forms;
CREATE POLICY "Active forms readable by anyone" ON public.forms
  AS PERMISSIVE FOR SELECT TO public
  USING (((is_active = true) OR ( SELECT (is_admin() OR has_role('comms_admin'::text))) OR ((event_id IS NOT NULL) AND (( SELECT (has_event_permission('events.view'::text, NULL::uuid) OR has_event_permission('events.create'::text, NULL::uuid))) OR (event_id IN ( SELECT permitted_event_ids('events.view'::text) AS permitted_event_ids)) OR (event_id IN ( SELECT permitted_event_ids('events.create'::text) AS permitted_event_ids))))));

-- reference_questions
DROP POLICY IF EXISTS "Program viewers can read reference questions" ON public.reference_questions;
DROP POLICY IF EXISTS "Anyone can read reference questions" ON public.reference_questions;
CREATE POLICY "Anyone can read reference questions" ON public.reference_questions
  AS PERMISSIVE FOR SELECT TO public
  USING (true);

-- slack_settings
DROP POLICY IF EXISTS "slack_settings_admin_read" ON public.slack_settings;
DROP POLICY IF EXISTS "slack_settings_select_all" ON public.slack_settings;
CREATE POLICY "slack_settings_select_all" ON public.slack_settings
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);

-- user_label_assignments
DROP POLICY IF EXISTS "Users read own label assignments, prayer room staff read all" ON public.user_label_assignments;
DROP POLICY IF EXISTS "Anyone can read label assignments" ON public.user_label_assignments;
CREATE POLICY "Anyone can read label assignments" ON public.user_label_assignments
  AS PERMISSIVE FOR SELECT TO public
  USING (true);

-- user_labels
DROP POLICY IF EXISTS "Hub users can read labels" ON public.user_labels;
DROP POLICY IF EXISTS "Anyone can read labels" ON public.user_labels;
CREATE POLICY "Anyone can read labels" ON public.user_labels
  AS PERMISSIVE FOR SELECT TO public
  USING (true);

-- Helpers (no policy references them once the above has run)
DROP FUNCTION IF EXISTS public.has_program_view_access(uuid);
DROP FUNCTION IF EXISTS public.is_active_hub_user();
