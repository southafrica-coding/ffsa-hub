-- Rollback 536_prayer_burn.sql
DROP TABLE IF EXISTS public.prayer_burn_slots;
DROP FUNCTION IF EXISTS public.prayer_burn_slots_self_claim_guard();
DROP TABLE IF EXISTS public.prayer_burns;
