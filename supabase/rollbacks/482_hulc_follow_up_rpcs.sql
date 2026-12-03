-- Rollback for 482_hulc_follow_up_rpcs.sql
--
-- Drops the RPCs 482 added. Tables and data from 479–481 are not
-- touched. Idempotent; safe where 482 was never applied.
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP FUNCTION IF EXISTS public.hulc_close_night(uuid);
DROP FUNCTION IF EXISTS public.hulc_explain_gap(uuid, text, text, integer, text);
DROP FUNCTION IF EXISTS public.hulc_night_gap_status(uuid);
DROP FUNCTION IF EXISTS public.hulc_set_count(uuid, text, integer);
DROP FUNCTION IF EXISTS public.hulc_lock_open_night(uuid);
DROP FUNCTION IF EXISTS public.hulc_owner_load(uuid);
DROP FUNCTION IF EXISTS public.hulc_log_access(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_log_contact(uuid, text, text, boolean);
DROP FUNCTION IF EXISTS public.hulc_set_next_step(uuid, text, timestamptz);
DROP FUNCTION IF EXISTS public.hulc_set_stage(uuid, text, text);
DROP FUNCTION IF EXISTS public.hulc_assign_owner(uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_require_caller();

COMMIT;
