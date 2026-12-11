-- ============================================================
-- FFSA Hub — Rollback 516: Prayer Set Scheduling access and eligible list
--
-- Drops public.prayer_set_people and public.prayer_set_positions (policies,
-- constraints, indexes, triggers and grants go with them), the helpers
-- can_manage_prayer_sets(), prayer_set_my_person_id() and
-- prayer_set_my_eligible_person_id(), and removes the prayer_set.schedule
-- permission with every grant of it (direct and via roles).
-- WARNING: deletes the eligible list (names, emails, carry-over notes). Export
-- first if 516 has been live.
-- Order: roll back 518, then 517, then this. Without CASCADE, running this while
-- 517/518 are still there fails loudly instead of dropping their tables.
-- Nothing in users, evaluations or prayer_room_* is touched.
-- Idempotent. Run on prod only with Jack's explicit OK.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS public.prayer_set_people;
DROP TABLE IF EXISTS public.prayer_set_positions;

DROP FUNCTION IF EXISTS public.prayer_set_my_eligible_person_id();
DROP FUNCTION IF EXISTS public.prayer_set_my_person_id();
DROP FUNCTION IF EXISTS public.can_manage_prayer_sets();

DELETE FROM public.user_permissions
 WHERE permission_id IN (SELECT id FROM public.permissions WHERE key = 'prayer_set.schedule');
DELETE FROM public.role_permissions
 WHERE permission_id IN (SELECT id FROM public.permissions WHERE key = 'prayer_set.schedule');
DELETE FROM public.permissions WHERE key = 'prayer_set.schedule';

COMMIT;
