-- Rollback for 475_missio_sunday_feedback_open_link.sql
--
-- Deletes every open_link row (they have no invite and cannot meet
-- 472's NOT NULLs), then restores 472's NOT NULLs and drops the
-- columns, constraints and indexes 475 (and 478) added. Invite rows are
-- not touched. Export the open-link notes first if they matter.
-- If 478 was applied, roll it back first (or not: this drops its index too).
--
-- Idempotent: safe to run twice. The delete selects on invite_id IS NULL
-- (only open_link rows have no invite, and the NOT NULL put back below
-- means none can exist afterwards), not on the source column this script
-- drops; every ALTER uses IF EXISTS.
-- Run on prod only with Jack's explicit OK.

BEGIN;

SET LOCAL search_path = '';

DROP INDEX IF EXISTS public.missio_sunday_feedback_open_link_read_idx;
DROP INDEX IF EXISTS public.missio_sunday_feedback_open_link_key;

-- 472 FORCE-es RLS, which applies to the table owner too; lift it for the one delete
-- (same transaction) so it works for a role without BYPASSRLS, then put it back.
ALTER TABLE IF EXISTS public.missio_sunday_feedback NO FORCE ROW LEVEL SECURITY;
DELETE FROM public.missio_sunday_feedback WHERE invite_id IS NULL;
ALTER TABLE IF EXISTS public.missio_sunday_feedback FORCE ROW LEVEL SECURITY;

ALTER TABLE IF EXISTS public.missio_sunday_feedback
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_source_shape_check,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_submitter_key_len,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_submitter_name_len,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_team_kind_check,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_source_check;

ALTER TABLE IF EXISTS public.missio_sunday_feedback
  DROP COLUMN IF EXISTS submitter_key,
  DROP COLUMN IF EXISTS submitter_name,
  DROP COLUMN IF EXISTS team_kind,
  DROP COLUMN IF EXISTS source;

ALTER TABLE IF EXISTS public.missio_sunday_feedback
  ALTER COLUMN invite_id     SET NOT NULL,
  ALTER COLUMN pco_plan_id   SET NOT NULL,
  ALTER COLUMN pco_team_id   SET NOT NULL,
  ALTER COLUMN pco_person_id SET NOT NULL,
  ALTER COLUMN rating        SET NOT NULL,
  ALTER COLUMN went_well     SET NOT NULL,
  ALTER COLUMN improve       SET NOT NULL;

COMMIT;
