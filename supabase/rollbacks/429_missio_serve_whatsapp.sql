-- ============================================================
-- Rollback for 429_missio_serve_whatsapp.sql
-- ============================================================
-- DRAFT. Not applied to any hosted database by the change that
-- adds this file. Restores only what 429 changed: drops the
-- columns and indexes 429 added, makes submitter_email NOT NULL
-- with a length check, and restores people team_ids 1–12.
-- Leaves 428's nullable in_house_church, time_ids 0–8, and
-- house_shape (NULL allowed). Fails if a WhatsApp row with a
-- null email is already stored, or if a WhatsApp sign-up stored
-- only a typed team (team_ids empty with team_other). Does not
-- touch earlier Missio migrations.
-- ============================================================

DROP INDEX IF EXISTS public.missio_serve_submissions_session_key;
DROP INDEX IF EXISTS public.missio_serve_submissions_thread_idx;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_email_shape;
ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_shape;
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
  ADD CONSTRAINT missio_serve_submissions_email_shape CHECK (
    length(submitter_email) BETWEEN 3 AND 200
  );

-- Put back 428's time_ids 0–8 for every source, in case an
-- earlier 429 draft replaced it with a source-specific check.
ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_len;
ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_time_ids_len
  CHECK (pg_catalog.cardinality(time_ids) BETWEEN 0 AND 8);

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape;
ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_house_shape CHECK (
    (in_house_church IS NULL AND house_id IS NULL)
    OR (in_house_church = true AND house_id IS NOT NULL)
    OR (in_house_church = false AND house_id IS NULL)
  );

ALTER TABLE public.missio_serve_people
  ADD CONSTRAINT missio_serve_people_teams_shape CHECK (
    pg_catalog.cardinality(team_ids) BETWEEN 1 AND 12
  );
