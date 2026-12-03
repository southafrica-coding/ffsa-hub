-- Rollback for 480_hulc_nights.sql
--
-- Roll back 482 and 481 first (they reference hulc_nights and the
-- night helpers). Drops nights, hosts, counters, gaps, QR links,
-- night types and the night helpers. Night data and QR tokens are
-- lost. Idempotent; safe where 480 was never applied.
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP TABLE IF EXISTS public.hulc_connect_links;
DROP TABLE IF EXISTS public.hulc_night_gaps;
DROP TABLE IF EXISTS public.hulc_night_counts;
DROP TABLE IF EXISTS public.hulc_night_hosts;
DROP TABLE IF EXISTS public.hulc_nights;
DROP TABLE IF EXISTS public.hulc_night_types;

DROP FUNCTION IF EXISTS public.hulc_can_run_night(uuid);
DROP FUNCTION IF EXISTS public.hulc_can_see_night(uuid);
DROP FUNCTION IF EXISTS public.hulc_caller_hosts_night(uuid);

COMMIT;
