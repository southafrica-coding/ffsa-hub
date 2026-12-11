-- ============================================================
-- FFSA Hub — Rollback 518: Prayer Set Scheduling grid and sub requests
--
-- Drops public.prayer_set_sub_requests and public.prayer_set_slots (their
-- policies, constraints, indexes, triggers and grants go with them) and 518's
-- helper / trigger functions.
-- WARNING: deletes every scheduled slot and sub request. Export first if 518 has
-- been live:
--   select * from public.prayer_set_slots;  select * from public.prayer_set_sub_requests;
-- Order: roll back 518 first, then 517, then 516.
-- Idempotent. Run on prod only with Jack's explicit OK.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS public.prayer_set_sub_requests;
DROP TABLE IF EXISTS public.prayer_set_slots;

DROP FUNCTION IF EXISTS public.prayer_set_sub_requests_member_guard();
DROP FUNCTION IF EXISTS public.prayer_set_rotation_is_final(uuid);
DROP FUNCTION IF EXISTS public.prayer_set_slot_person_id(uuid);

COMMIT;
