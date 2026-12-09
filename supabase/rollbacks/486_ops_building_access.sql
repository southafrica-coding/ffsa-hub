-- Rollback for 486_ops_building_access.sql
--
-- Run 487's rollback first. Drops every ops_access_* table and function
-- (can_sponsor_ops_access from 487 too, in case 487's rollback was skipped),
-- then removes the three permission keys. Grants of those keys
-- (user_permissions, role_permissions) are deleted first, explicitly, so
-- the permission delete can't be blocked or leave grants behind.
-- THIS DELETES THE ACCESS LIST, SIGNATURES AND ALARM LOG. Export them first
-- if they matter. Idempotent. Run on prod only with Jack's explicit OK.

BEGIN;

SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.can_sponsor_ops_access(uuid);
DROP FUNCTION IF EXISTS public.ops_access_user_link_ok(uuid, uuid);

DROP TABLE IF EXISTS public.ops_access_failed_lockups, public.ops_access_lockup_checklists,
  public.ops_access_alarm_state, public.ops_access_alarm_log, public.ops_access_acks,
  public.ops_access_members, public.ops_access_groups, public.ops_access_rpc_ctx,
  public.ops_access_olarm_throttle CASCADE;

DROP FUNCTION IF EXISTS public.ops_access_log_alarm(text, integer, text, text, integer, text, boolean);  -- r8 signature, in case
DROP FUNCTION IF EXISTS public.ops_access_log_alarm(text, integer, text, text);  -- pre-r8 signature, in case
DROP FUNCTION IF EXISTS public.ops_access_olarm_claim(text);  -- pre-r9 signature, in case
DROP FUNCTION IF EXISTS public.ops_access_log_alarm(uuid, text, integer, text, text, integer, text, boolean);
DROP FUNCTION IF EXISTS public.ops_access_olarm_claim(uuid, text);
DROP FUNCTION IF EXISTS public.ops_access_set_area_state(uuid, integer, text, text);
DROP FUNCTION IF EXISTS public.ops_access_alarm_allowed_for(uuid);
DROP FUNCTION IF EXISTS public.ops_access_user_name(uuid);
DROP FUNCTION IF EXISTS public.ops_access_face_enroller_ids();
DROP FUNCTION IF EXISTS public.ops_access_walkthrough_signoff_ids();
DROP FUNCTION IF EXISTS public.ops_access_holds_walkthrough_signoff(uuid);
DROP FUNCTION IF EXISTS public.ops_access_gates_valid(uuid, timestamptz, timestamptz, uuid, timestamptz, uuid);
DROP FUNCTION IF EXISTS public.ops_access_holds_face_enrol(uuid);
DROP FUNCTION IF EXISTS public.ops_access_sign(uuid, text, text, text, text);
DROP FUNCTION IF EXISTS public.ops_access_tick_walkthrough(uuid);
DROP FUNCTION IF EXISTS public.ops_access_mark_face(uuid);
DROP FUNCTION IF EXISTS public.ops_access_alarm_allowed(uuid);
DROP FUNCTION IF EXISTS public.ops_access_members_guard();
DROP FUNCTION IF EXISTS public.ops_access_members_cap();
DROP FUNCTION IF EXISTS public.ops_access_groups_cap_floor();
DROP FUNCTION IF EXISTS public.ops_access_caller_name();
DROP FUNCTION IF EXISTS public.can_enrol_ops_access_face();
DROP FUNCTION IF EXISTS public.can_signoff_ops_access_walkthrough();
DROP FUNCTION IF EXISTS public.is_ops_access_admin();

DELETE FROM public.user_permissions
 WHERE permission_id IN (SELECT id FROM public.permissions
                          WHERE key IN ('operations.access.admin', 'operations.access.face_enrol', 'operations.access.walkthrough_signoff'));
DELETE FROM public.role_permissions
 WHERE permission_id IN (SELECT id FROM public.permissions
                          WHERE key IN ('operations.access.admin', 'operations.access.face_enrol', 'operations.access.walkthrough_signoff'));
DELETE FROM public.permissions WHERE key IN ('operations.access.admin', 'operations.access.face_enrol', 'operations.access.walkthrough_signoff');

COMMIT;
