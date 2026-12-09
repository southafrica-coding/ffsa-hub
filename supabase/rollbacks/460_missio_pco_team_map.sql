-- Rollback for 460_missio_pco_team_map.sql
--
-- Drops the two tables 460 added (policies, grants, triggers and
-- indexes go with them). Does not drop public.handle_updated_at()
-- or public.is_admin(), which other tables use. Drops any later
-- admin edits to the map or service type id along with the seed.
-- Idempotent: safe to run more than once, and safe on a database
-- where 460 was never applied.
--
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP TABLE IF EXISTS public.missio_pco_team_map;
DROP TABLE IF EXISTS public.missio_pco_config;

COMMIT;
