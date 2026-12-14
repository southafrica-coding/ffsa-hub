-- ============================================================
-- FFSA Hub — Rollback 521: optional daily send cap
--
-- Drops campaigns.daily_send_cap. Existing sends go back to full speed.
-- Idempotent. Run on prod only with Jack's explicit OK.
-- Do not apply migration 521, or this rollback, until that word.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.campaigns
  DROP CONSTRAINT IF EXISTS campaigns_daily_send_cap_ck;

ALTER TABLE public.campaigns
  DROP COLUMN IF EXISTS daily_send_cap;

COMMIT;
