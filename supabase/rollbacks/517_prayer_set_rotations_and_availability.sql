-- ============================================================
-- FFSA Hub — Rollback 517: Prayer Set Scheduling rotations and availability
--
-- Drops public.prayer_set_availability, public.prayer_set_rotation_dates and
-- public.prayer_set_rotations (policies, constraints, indexes, triggers and
-- grants go with them) and 517's functions, including the gate function
-- prayer_set_pending_availability().
-- WARNING: deletes every rotation and every availability answer (including
-- concerns). Export first if 517 has been live.
-- Order: roll back 518 FIRST (its slots reference these tables; without
-- CASCADE this fails loudly instead of dropping 518's tables), then 517, then 516.
-- Idempotent. Run on prod only with Jack's explicit OK.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS public.prayer_set_availability;
DROP TABLE IF EXISTS public.prayer_set_rotation_dates;
DROP TABLE IF EXISTS public.prayer_set_rotations;

DROP FUNCTION IF EXISTS public.prayer_set_pending_availability();
DROP FUNCTION IF EXISTS public.prayer_set_rotation_open_for_availability(uuid);
DROP FUNCTION IF EXISTS public.prayer_set_availability_member_guard();

COMMIT;
