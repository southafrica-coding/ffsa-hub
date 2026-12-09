-- 458_tighten_open_rls.sql
--
-- Follow-up to 457 (anon table grants revoked; applied to prod 2026-11-30
-- 17:37 SAST). Since 457, anon has no table grants on these tables, but the
-- policies below were still open to every signed-in user, Store buyers
-- (auth users with no public.users row) included:
--
--   slack_settings          SELECT true for authenticated (bot_token_ref!)
--   user_label_assignments  SELECT true
--   user_labels             SELECT true
--   consent_records         INSERT WITH CHECK true (anyone could write
--                           consent rows for any user / application)
--   consent_agreements      SELECT true
--   reference_questions     SELECT true
--   forms                   SELECT when is_active = true
--   event_feedback_forms    SELECT when status = 'open'
--
-- Each open policy is replaced by one scoped to who actually reads the
-- table with a user session (see docs in the approach note). Manage and
-- restrictive policies are untouched. service_role (BYPASSRLS) is
-- unaffected: the Slack notifier, public /fb, /f, /apply, /reference,
-- /legal/consent and the prayer-room API all read through it.
--
-- Two small SECURITY DEFINER helpers are added. Both read only the caller's
-- own rows, run with search_path '' (every name fully qualified), and are
-- executable by authenticated and service_role only (not PUBLIC, not anon).
--
-- Deactivated users: has_org_role, is_program_staff and is_program_leader
-- do not check users.is_active (left as they are), so every branch below
-- that relies on them also requires public.is_active_hub_user(). A still-
-- valid JWT of a deactivated user therefore gets nothing from 458's
-- policies.
--
-- Idempotent: helpers use CREATE OR REPLACE, every policy is dropped with
-- IF EXISTS before it is created. Rollback:
-- supabase/rollbacks/458_tighten_open_rls.sql (recreates the exact prior
-- policies captured from prod pg_policies on 2026-11-30).

-- ────────────────────────────────────────────────────────────
-- Helpers
-- ────────────────────────────────────────────────────────────

-- True when the caller has an active Hub account (a public.users row that
-- is not deactivated). Store buyers and deactivated users get false. Same
-- test the role/permission helpers (has_role, has_permission, ...) apply.
CREATE OR REPLACE FUNCTION public.is_active_hub_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.is_active IS NOT FALSE
  );
$$;

-- True when the caller can open the program page's reference-questions
-- data: an active Hub user who is admin, has schools access to the
-- program, is program staff, or holds any schools.* permission (direct or
-- via a role bundle, global or scoped to this program). Mirrors the app
-- gate on /schools/[programId].
--
-- The two EXISTS blocks are has_permission_for(key, program) for the eight
-- keys in one query each (same joins and scope rule as the prod body), and
-- is_active_hub_user() covers is_program_staff and the is_program_leader
-- arm of has_schools_access, which skip users.is_active.
CREATE OR REPLACE FUNCTION public.has_program_view_access(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_hub_user()
     AND (
          public.is_admin()
       OR public.has_schools_access(target_program_id)
       OR public.is_program_staff(target_program_id)
       OR EXISTS (
            SELECT 1
            FROM public.user_permissions up
            JOIN public.permissions p ON p.id = up.permission_id
            WHERE up.user_id = (SELECT auth.uid())
              AND p.key = ANY (ARRAY[
                'schools.view',
                'schools.manage',
                'schools.view_applications',
                'schools.approve_applications',
                'schools.manage_enrollments',
                'schools.manage_attendance',
                'schools.assignable_as_contact',
                'schools.templates.manage'
              ])
              AND (
                up.scope_type IS NULL
                OR (up.scope_type = 'program' AND up.scope_id = target_program_id)
              )
          )
       OR EXISTS (
            SELECT 1
            FROM public.user_roles ur
            JOIN public.role_permissions rp ON rp.role_id = ur.role_id
            JOIN public.permissions p ON p.id = rp.permission_id
            WHERE ur.user_id = (SELECT auth.uid())
              AND p.key = ANY (ARRAY[
                'schools.view',
                'schools.manage',
                'schools.view_applications',
                'schools.approve_applications',
                'schools.manage_enrollments',
                'schools.manage_attendance',
                'schools.assignable_as_contact',
                'schools.templates.manage'
              ])
              AND (
                ur.scope_type IS NULL
                OR (ur.scope_type = 'program' AND ur.scope_id = target_program_id)
              )
          )
     );
$$;

REVOKE ALL ON FUNCTION public.is_active_hub_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_program_view_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_hub_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_program_view_access(uuid) TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 1. slack_settings: admins only (service_role bypasses RLS)
--    Only reader: src/lib/slack/notify.ts resolveActivityChannelId via
--    createAdminClient. No writers in the app.
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "slack_settings_select_all" ON public.slack_settings;
DROP POLICY IF EXISTS "slack_settings_admin_read" ON public.slack_settings;
CREATE POLICY "slack_settings_admin_read" ON public.slack_settings
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

-- ────────────────────────────────────────────────────────────
-- 2. user_label_assignments: own rows, or prayer-room staff
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Anyone can read label assignments" ON public.user_label_assignments;
DROP POLICY IF EXISTS "Users read own label assignments, prayer room staff read all" ON public.user_label_assignments;
CREATE POLICY "Users read own label assignments, prayer room staff read all"
  ON public.user_label_assignments
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_prayer_room_staff()));

-- ────────────────────────────────────────────────────────────
-- 3. user_labels: any active Hub user (label names, not personal data;
--    applicants embed them in /api/prayer-room/applications/my-status)
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Anyone can read labels" ON public.user_labels;
DROP POLICY IF EXISTS "Hub users can read labels" ON public.user_labels;
CREATE POLICY "Hub users can read labels" ON public.user_labels
  FOR SELECT TO authenticated
  USING ((SELECT public.is_active_hub_user()));

-- ────────────────────────────────────────────────────────────
-- 4. consent_records INSERT: only your own, never tied to an application
--    (application consent is written by /api/public/applications through
--    service_role). Session insert: /api/consent POST with user_id = user.id.
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Anyone can insert consent records" ON public.consent_records;
DROP POLICY IF EXISTS "Users can insert own consent records" ON public.consent_records;
CREATE POLICY "Users can insert own consent records" ON public.consent_records
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND application_id IS NULL);

-- ────────────────────────────────────────────────────────────
-- 5. consent_agreements: any active Hub user (the consent gate, profile,
--    /api/consent and the agreements print page read it with the session)
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Anyone can read consent agreements" ON public.consent_agreements;
DROP POLICY IF EXISTS "Hub users can read consent agreements" ON public.consent_agreements;
CREATE POLICY "Hub users can read consent agreements" ON public.consent_agreements
  FOR SELECT TO authenticated
  USING ((SELECT public.is_active_hub_user()));

-- ────────────────────────────────────────────────────────────
-- 6. reference_questions: people who can open the program
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Anyone can read reference questions" ON public.reference_questions;
DROP POLICY IF EXISTS "Program viewers can read reference questions" ON public.reference_questions;
CREATE POLICY "Program viewers can read reference questions" ON public.reference_questions
  FOR SELECT TO authenticated
  USING (public.has_program_view_access(program_id));

-- ────────────────────────────────────────────────────────────
-- 7. forms: drop "is_active = true" for everyone. Staff branches are kept
--    as they were; the one non-staff session read (the Missio weekly
--    feedback form, filled by pastors, coaches and house church leaders)
--    keeps working via has_org_role.
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Active forms readable by anyone" ON public.forms;
DROP POLICY IF EXISTS "Staff and Missio house roles can read forms" ON public.forms;
CREATE POLICY "Staff and Missio house roles can read forms" ON public.forms
  FOR SELECT TO authenticated
  USING (
    (
      is_active = true
      AND kind = 'missio_weekly_feedback'
      AND event_id IS NULL
      AND (SELECT public.has_org_role('missio', ARRAY['pastor', 'coach', 'house_church_leader']))
      AND (SELECT public.is_active_hub_user())
    )
    OR (SELECT (public.is_admin() OR public.has_role('comms_admin')))
    OR (
      event_id IS NOT NULL
      AND (
        (SELECT (public.has_event_permission('events.view', NULL::uuid)
                 OR public.has_event_permission('events.create', NULL::uuid)))
        OR event_id IN (SELECT public.permitted_event_ids('events.view'))
        OR event_id IN (SELECT public.permitted_event_ids('events.create'))
      )
    )
  );

-- ────────────────────────────────────────────────────────────
-- 8. event_feedback_forms: drop "status = 'open'" for everyone. Public
--    /fb and /api/fb read through service_role; only event staff read with
--    a session.
-- ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Open feedback forms readable by anyone" ON public.event_feedback_forms;
DROP POLICY IF EXISTS "Event staff can read feedback forms" ON public.event_feedback_forms;
CREATE POLICY "Event staff can read feedback forms" ON public.event_feedback_forms
  FOR SELECT TO authenticated
  USING (
    (SELECT (public.is_admin()
             OR public.has_role('events_admin')
             OR public.has_event_permission('events.view', NULL::uuid)
             OR public.has_event_permission('events.create', NULL::uuid)))
    OR event_id IN (SELECT public.permitted_event_ids('events.view'))
    OR event_id IN (SELECT public.permitted_event_ids('events.create'))
  );
