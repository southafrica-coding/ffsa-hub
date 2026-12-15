-- ============================================================
-- FFSA Hub — Migration 521: optional daily send cap on a campaign
-- ============================================================
-- NOT APPLIED. Do not run this in production until the deliverability
-- PR is ready to ship. The app treats a missing column as "no cap"
-- and keeps the existing full-speed send.
--
-- When daily_send_cap is set, sendCampaignBatch sends at most that
-- many recipients per Africa/Johannesburg day and orders the rest of
-- the audience by engagement. NULL leaves the current behaviour.
--
-- Lock: ADD COLUMN and ADD CONSTRAINT take a brief ACCESS EXCLUSIVE
-- lock on campaigns. lock_timeout fails fast instead of queueing
-- (just re-run).
--
-- Rollback: supabase/rollbacks/521_campaign_daily_send_cap.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS daily_send_cap integer;

ALTER TABLE public.campaigns
  DROP CONSTRAINT IF EXISTS campaigns_daily_send_cap_ck;

ALTER TABLE public.campaigns
  ADD CONSTRAINT campaigns_daily_send_cap_ck
  CHECK (daily_send_cap IS NULL OR (daily_send_cap >= 1 AND daily_send_cap <= 100000));

COMMENT ON COLUMN public.campaigns.daily_send_cap IS
  'Optional. When set, the campaign sender sends at most this many recipients per Johannesburg day, most recently engaged first. NULL keeps the existing full-speed send.';

COMMIT;
