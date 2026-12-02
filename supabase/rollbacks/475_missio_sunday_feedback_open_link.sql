-- Rollback for 475_missio_sunday_feedback_open_link.sql
--
-- Deletes every open_link row (they have no invite and cannot meet
-- 472's NOT NULLs), then restores 472's NOT NULLs and drops the
-- columns, constraints and index 475 added. Invite rows are not
-- touched. Export the open-link notes first if they matter.
-- Idempotent. Run on prod only with Jack's explicit OK.

BEGIN;

SET LOCAL search_path = '';

DROP INDEX IF EXISTS public.missio_sunday_feedback_open_link_key;

DELETE FROM public.missio_sunday_feedback WHERE source = 'open_link';

ALTER TABLE public.missio_sunday_feedback
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_source_shape_check,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_submitter_key_len,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_submitter_name_len,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_team_kind_check,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_source_check;

ALTER TABLE public.missio_sunday_feedback
  DROP COLUMN IF EXISTS submitter_key,
  DROP COLUMN IF EXISTS submitter_name,
  DROP COLUMN IF EXISTS team_kind,
  DROP COLUMN IF EXISTS source;

ALTER TABLE public.missio_sunday_feedback
  ALTER COLUMN invite_id     SET NOT NULL,
  ALTER COLUMN pco_plan_id   SET NOT NULL,
  ALTER COLUMN pco_team_id   SET NOT NULL,
  ALTER COLUMN pco_person_id SET NOT NULL,
  ALTER COLUMN rating        SET NOT NULL,
  ALTER COLUMN went_well     SET NOT NULL,
  ALTER COLUMN improve       SET NOT NULL;

COMMIT;
