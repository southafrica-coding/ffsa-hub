-- Rollback for 515_ops_access_alarm_super_admin.sql
--
-- Puts public.ops_access_alarm_allowed_for back to 486's definition: only an
-- active list member with valid gates has the alarm. Super admins with no list
-- row lose the alarm again (the Hub then shows "Your alarm permission isn't on"
-- and a press is refused). Idempotent. Run on prod only with Jack's explicit OK.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.ops_access_alarm_allowed_for(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.ops_access_members m
     JOIN public.users u ON u.id = m.user_id
     WHERE m.user_id = p_user
       AND m.status = 'active'
       AND public.ops_access_gates_valid(m.user_id, m.signed_at, m.walkthrough_at, m.walkthrough_by,
                                          m.face_enrolled_at, m.face_enrolled_by)
       AND u.is_active IS NOT FALSE);
$$;
REVOKE ALL ON FUNCTION public.ops_access_alarm_allowed_for(uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
