-- ============================================================
-- 515 — Building Access: an active super admin has the alarm
-- ============================================================
-- Jack, 10 Dec 2026, 14:55 SAST: "ok superadmins need to be added automatically
-- please". Until now public.ops_access_alarm_allowed_for(p_user) was true only for
-- an ACTIVE ops_access_members row with valid gates (signed + walkthrough + face).
-- ops_access_members has 0 rows and nobody can become active through the list
-- (nobody holds walkthrough_signoff / face_enrol), so nobody had the alarm.
--
-- This changes ONE function. An active super admin now passes
-- ops_access_alarm_allowed_for without a list row or onboarding:
--   · account active: public.users.is_active IS NOT FALSE (same test the row path uses);
--   · role: public.user_roles -> public.roles.name = 'super_admin', GLOBAL only
--     (scope_type IS NULL), exactly like public.has_any_role / public.is_admin().
-- A plain admin, an operations.access.admin holder, a scoped super_admin row and an
-- inactive account do NOT pass. The existing list-row branch is copied unchanged,
-- so everyone else's answer is the same as before.
--
-- Everything that matters already goes through this one function, so nothing else
-- changes:
--   ops_access_alarm_allowed(uuid)   (the session check: tab, /alarm, dashboard card,
--                                     the press's alarmAllowedOnServer, 2 RLS selects)
--   ops_access_olarm_claim, ops_access_log_alarm (non-refusals), ops_access_set_area_state
-- The press is still logged under the person's own name (ops_access_user_name(p_actor)).
-- The two RLS policies that call ops_access_alarm_allowed (members select, alarm
-- state select) already admit a super admin through is_ops_access_admin(), so their
-- effective access does not change.
--
-- Access: unchanged. CREATE OR REPLACE keeps the function's existing grants, and the
-- REVOKE below re-states them (nobody but the definer functions may call it).
-- Safe to re-run. No data is read or written. No table, column or policy changes.
--
-- Rollback: supabase/rollbacks/515_ops_access_alarm_super_admin.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.ops_access_alarm_allowed_for(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL AND (
    -- 486's rule, unchanged: an active list member with all three gates valid.
    EXISTS (
      SELECT 1 FROM public.ops_access_members m
       JOIN public.users u ON u.id = m.user_id
       WHERE m.user_id = p_user
         AND m.status = 'active'
         AND public.ops_access_gates_valid(m.user_id, m.signed_at, m.walkthrough_at, m.walkthrough_by,
                                            m.face_enrolled_at, m.face_enrolled_by)
         AND u.is_active IS NOT FALSE)
    -- 515: an active super admin (global role), no list row needed.
    OR EXISTS (
      SELECT 1 FROM public.users u
       JOIN public.user_roles ur ON ur.user_id = u.id
       JOIN public.roles r ON r.id = ur.role_id
       WHERE u.id = p_user
         AND u.is_active IS NOT FALSE
         AND r.name = 'super_admin'
         AND ur.scope_type IS NULL)
  );
$$;
REVOKE ALL ON FUNCTION public.ops_access_alarm_allowed_for(uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;

-- ============================================================
-- Validation (after apply; read-only)
--   -- every ACTIVE global super admin now answers true, with no list row:
--   SELECT u.id, public.ops_access_alarm_allowed_for(u.id) AS allowed
--     FROM public.users u
--     JOIN public.user_roles ur ON ur.user_id = u.id AND ur.scope_type IS NULL
--     JOIN public.roles r ON r.id = ur.role_id AND r.name = 'super_admin'
--    WHERE u.is_active IS NOT FALSE;
--   -- plain admins with no row answer false:
--   SELECT u.id, public.ops_access_alarm_allowed_for(u.id) AS allowed
--     FROM public.users u
--     JOIN public.user_roles ur ON ur.user_id = u.id AND ur.scope_type IS NULL
--     JOIN public.roles r ON r.id = ur.role_id AND r.name = 'admin'
--    WHERE NOT EXISTS (SELECT 1 FROM public.user_roles x JOIN public.roles y ON y.id = x.role_id
--                       WHERE x.user_id = u.id AND y.name = 'super_admin')
--      AND NOT EXISTS (SELECT 1 FROM public.ops_access_members m WHERE m.user_id = u.id);
-- ============================================================
