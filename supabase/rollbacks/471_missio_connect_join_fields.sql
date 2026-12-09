-- Rollback for 471_missio_connect_join_fields.sql
--
-- Drops the columns and CHECKs 471 added, and restores
-- connect_responses_source_check to qr | manual | pco (332)
-- plus the pre-471 source column comment.
-- Idempotent: safe to run more than once, and safe on a
-- database where 471 was never applied.
--
-- Fails if a row already has source = 'whatsapp', because the
-- restored check does not allow that value. Change or delete
-- those rows first. New columns are dropped with their data.
--
-- Does not touch missio_followups or any 332 objects.
-- Run on prod only with Jack's explicit OK.

BEGIN;

SET LOCAL search_path = '';

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_knows_someone_names_when_yes_check;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_life_stage_other_when_other_check;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_heard_about_other_when_other_check;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_baptism_interest_when_not_baptized_check;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_age_range_check;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_life_stage_check;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_heard_about_check;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_baptism_interest_check;

ALTER TABLE public.connect_responses
  DROP COLUMN IF EXISTS area,
  DROP COLUMN IF EXISTS knows_someone,
  DROP COLUMN IF EXISTS knows_someone_names,
  DROP COLUMN IF EXISTS age_range,
  DROP COLUMN IF EXISTS life_stage,
  DROP COLUMN IF EXISTS life_stage_other,
  DROP COLUMN IF EXISTS heard_about,
  DROP COLUMN IF EXISTS heard_about_other,
  DROP COLUMN IF EXISTS baptized,
  DROP COLUMN IF EXISTS baptism_interest,
  DROP COLUMN IF EXISTS data_consent_at,
  DROP COLUMN IF EXISTS consent_version,
  DROP COLUMN IF EXISTS whatsapp_opt_in;

ALTER TABLE public.connect_responses
  DROP CONSTRAINT IF EXISTS connect_responses_source_check;

ALTER TABLE public.connect_responses
  ADD CONSTRAINT connect_responses_source_check
  CHECK (source IN ('qr', 'manual', 'pco'));

COMMENT ON COLUMN public.connect_responses.source IS
  'qr, manual, or pco. Authenticated insert is limited to manual. qr and pco are service-role only.';

COMMIT;
