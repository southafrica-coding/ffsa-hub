-- Rollback for 479_hulc_structure_roles.sql
--
-- Roll back 482, 481 and 480 first. Drops regions, campuses, HULC
-- role grants and the role helpers. Does not touch is_admin(),
-- is_active_hub_user(), handle_updated_at(), users or any
-- department table. Grants are lost; export first if they matter.
-- Idempotent; safe where 479 was never applied.
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP TABLE IF EXISTS public.hulc_roles;
DROP TABLE IF EXISTS public.hulc_campuses;
DROP TABLE IF EXISTS public.hulc_regions;

DROP FUNCTION IF EXISTS public.hulc_roles_revoke_expired();
DROP FUNCTION IF EXISTS public.hulc_caller_has_role(text[]);
DROP FUNCTION IF EXISTS public.hulc_role_covers(uuid, uuid, text[]);
DROP FUNCTION IF EXISTS public.hulc_user_role_covers(uuid, uuid, uuid, text[]);
DROP FUNCTION IF EXISTS public.hulc_core_team_cap();

COMMIT;
