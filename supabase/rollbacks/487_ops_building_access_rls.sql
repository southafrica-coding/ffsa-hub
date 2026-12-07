-- Rollback for 487_ops_building_access_rls.sql
--
-- Drops 487's policies and helper functions (can_sponsor_ops_access,
-- ops_access_user_link_ok). Leaves RLS enabled on the tables, so they stay
-- closed to the app role until 486's rollback drops them. Nothing is deleted.
-- Run this BEFORE 486's rollback. Idempotent. Run on prod only with Jack's
-- explicit OK.

BEGIN;

SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ops_access_groups', 'ops_access_members', 'ops_access_acks',
    'ops_access_alarm_log', 'ops_access_alarm_state', 'ops_access_lockup_checklists',
    'ops_access_failed_lockups']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_write', t);
    END IF;
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.can_sponsor_ops_access(uuid);
DROP FUNCTION IF EXISTS public.ops_access_user_link_ok(uuid, uuid);

COMMIT;
