-- ============================================================
-- FFSA Hub — Migration 471: Missio connect join fields
-- ============================================================
-- Extends public.connect_responses (332) for the Missio join
-- form and WhatsApp join path (draft.md §9–10). New columns
-- are nullable so existing qr / manual / pco rows stay valid.
-- Required fields and “present when …” rules for new submits
-- are enforced in the application, not here.
--
-- Adds 'whatsapp' to connect_responses_source_check (the
-- inline CHECK from 332; confirmed on prod 1 Dec 2026 as
-- qr | manual | pco). Public web cards stay source qr;
-- this WhatsApp path writes source whatsapp (service role,
-- same as qr and pco). Authenticated insert stays manual
-- only; this migration does not change RLS.
--
-- Pair CHECKs (nullable-friendly, so old rows remain valid):
--   * knows_someone_names only when knows_someone is true
--   * life_stage_other only when life_stage is other
--   * heard_about_other only when heard_about is other
--   * baptism_interest only when baptized is false
-- They reject inconsistent combinations, including a set
-- child with a NULL parent. Boolean parents use IS TRUE /
-- IS FALSE (NULL is not true/false). Text parents use
-- IS NOT DISTINCT FROM 'other' because NULL = 'other'
-- is NULL and a NULL CHECK passes. They do not require
-- the conditional field when the parent is set.
--
-- Does not touch missio_followups. Does not add
-- preferred_house_id. No functions, grants, or policies.
--
-- Numbered 471. origin/main is at 470_fleet_closures_for_sale
-- (3ca0dcee, #793 on top of #795). 460–462 are in use on
-- unmerged branches (PCO team map, schedule request, drip
-- HMAC, and Gideon's maintenance_request_flow). 463–469 are
-- reserved for Gideon's renumber. No 471 on main, remotes,
-- or other local branches.
--
-- NOT APPLIED. Vercel previews share the production
-- database, so applying this anywhere is Jack's call.
--
-- Rollback: supabase/rollbacks/471_missio_connect_join_fields.sql
-- Idempotent. Safe to run twice. One transaction. No DO
-- blocks.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';

-- ────────────────────────────────────────────────────────────
-- 1. New columns (all nullable)
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS area text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS knows_someone boolean;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS knows_someone_names text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS age_range text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS life_stage text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS life_stage_other text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS heard_about text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS heard_about_other text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS baptized boolean;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS baptism_interest text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS data_consent_at timestamptz;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS consent_version text;

ALTER TABLE public.connect_responses
  ADD COLUMN IF NOT EXISTS whatsapp_opt_in boolean;

COMMENT ON COLUMN public.connect_responses.area IS
  'Free-text area or city. Required on new public submits (application). Pastors place people; this form does not store a preferred house.';

COMMENT ON COLUMN public.connect_responses.knows_someone IS
  'Whether they know anyone at Missio or in a house church. Null if skipped.';

COMMENT ON COLUMN public.connect_responses.knows_someone_names IS
  'Name, and house church if known, of people they know at Missio. Only when knows_someone is true.';

COMMENT ON COLUMN public.connect_responses.age_range IS
  'under_18, 18_24, 25_34, 35_44, 45_54, 55_64, or 65_plus.';

COMMENT ON COLUMN public.connect_responses.life_stage IS
  'high_school, university, working, retired, or other.';

COMMENT ON COLUMN public.connect_responses.life_stage_other IS
  'Free text when life_stage is other.';

COMMENT ON COLUMN public.connect_responses.heard_about IS
  'friend_family, social, google, walked_past, or other.';

COMMENT ON COLUMN public.connect_responses.heard_about_other IS
  'Free text when heard_about is other.';

COMMENT ON COLUMN public.connect_responses.baptized IS
  'Whether they have been baptised. Column spelling follows the existing American schema; copy uses baptised.';

COMMENT ON COLUMN public.connect_responses.baptism_interest IS
  'yes, maybe, or no. Only when baptized is false.';

COMMENT ON COLUMN public.connect_responses.data_consent_at IS
  'When they agreed to the Missio connect consent. Set on agree / Send. Null on rows from before this form.';

COMMENT ON COLUMN public.connect_responses.consent_version IS
  'Consent copy version. First version: missio-connect-2026-12.';

COMMENT ON COLUMN public.connect_responses.whatsapp_opt_in IS
  'True when they agree (web or WhatsApp). STOP later clears opt-in as today. Null on rows from before this form.';

-- ────────────────────────────────────────────────────────────
-- 2. Enum CHECKs (NULL allowed)
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_age_range_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_age_range_check
  CHECK (
    age_range IS NULL
    OR age_range IN (
      'under_18',
      '18_24',
      '25_34',
      '35_44',
      '45_54',
      '55_64',
      '65_plus'
    )
  );

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_life_stage_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_life_stage_check
  CHECK (
    life_stage IS NULL
    OR life_stage IN (
      'high_school',
      'university',
      'working',
      'retired',
      'other'
    )
  );

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_heard_about_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_heard_about_check
  CHECK (
    heard_about IS NULL
    OR heard_about IN (
      'friend_family',
      'social',
      'google',
      'walked_past',
      'other'
    )
  );

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_baptism_interest_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_baptism_interest_check
  CHECK (
    baptism_interest IS NULL
    OR baptism_interest IN ('yes', 'maybe', 'no')
  );

-- ────────────────────────────────────────────────────────────
-- 3. Pair CHECKs (inconsistent combinations only)
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_knows_someone_names_when_yes_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_knows_someone_names_when_yes_check
  CHECK (knows_someone_names IS NULL OR knows_someone IS TRUE);

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_life_stage_other_when_other_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_life_stage_other_when_other_check
  CHECK (life_stage_other IS NULL OR life_stage IS NOT DISTINCT FROM 'other');

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_heard_about_other_when_other_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_heard_about_other_when_other_check
  CHECK (heard_about_other IS NULL OR heard_about IS NOT DISTINCT FROM 'other');

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_baptism_interest_when_not_baptized_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_baptism_interest_when_not_baptized_check
  CHECK (baptism_interest IS NULL OR baptized IS FALSE);

-- ────────────────────────────────────────────────────────────
-- 4. source: add whatsapp, keep qr / manual / pco
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_source_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_source_check
  CHECK (source IN ('qr', 'manual', 'pco', 'whatsapp'));

COMMENT ON COLUMN public.connect_responses.source IS
  'qr, manual, pco, or whatsapp. Authenticated insert is limited to manual. qr, pco and whatsapp are service-role only.';

COMMIT;
