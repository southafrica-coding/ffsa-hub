-- ============================================================
-- Rollback for 429_missio_serve_whatsapp.sql
-- ============================================================
-- DRAFT. Not applied to any hosted database by the change that
-- adds this file. Restores the 426/428 Volunteers column
-- constraints and drops the columns 429 added. Fails if a
-- WhatsApp row with a null email or house is already stored.
-- Does not touch earlier Missio migrations.
-- ============================================================

DROP INDEX IF EXISTS public.missio_serve_submissions_session_key;
DROP INDEX IF EXISTS public.missio_serve_submissions_thread_idx;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_email_shape;
ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_shape;
ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape;
ALTER TABLE public.missio_serve_people
  DROP CONSTRAINT IF EXISTS missio_serve_people_teams_shape;

ALTER TABLE public.missio_serve_submissions
  DROP COLUMN IF EXISTS thread_id;
ALTER TABLE public.missio_serve_submissions
  DROP COLUMN IF EXISTS session_id;
ALTER TABLE public.missio_serve_submissions
  DROP COLUMN IF EXISTS contact_id;

ALTER TABLE public.missio_serve_submissions
  ALTER COLUMN submitter_email SET NOT NULL;
ALTER TABLE public.missio_serve_submissions
  ALTER COLUMN in_house_church SET NOT NULL;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_email_shape CHECK (
    length(submitter_email) BETWEEN 3 AND 200
  );
ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_time_ids_shape CHECK (
    pg_catalog.cardinality(time_ids) BETWEEN 1 AND 8
  );
ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_house_shape CHECK (
    (in_house_church = true AND house_id IS NOT NULL)
    OR (in_house_church = false AND house_id IS NULL)
  );
ALTER TABLE public.missio_serve_people
  ADD CONSTRAINT missio_serve_people_teams_shape CHECK (
    pg_catalog.cardinality(team_ids) BETWEEN 1 AND 12
  );
