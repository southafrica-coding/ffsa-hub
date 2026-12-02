-- Rollback for 483_hulc_capture_host_reads.sql
--
-- Drops the five functions 483 added. Tables, data and the 479–482
-- functions are not touched. Idempotent; safe where 483 was never applied.
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP FUNCTION IF EXISTS public.hulc_reverse_opt_out(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_host_night_people(uuid);
DROP FUNCTION IF EXISTS public.hulc_night_capture_counts(uuid);
DROP FUNCTION IF EXISTS public.hulc_bump_count(uuid, text, integer);
DROP FUNCTION IF EXISTS public.hulc_capture(jsonb);

COMMIT;
