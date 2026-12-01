-- Rollback for 428_missio_serve_form_config
-- Drops the form config table and restores the original submissions checks.
-- Restore will fail if any sign-up stored a null availability, experience,
-- or in_house_church, or an empty time_ids array, after 428 was applied.

DROP TRIGGER IF EXISTS missio_serve_form_config_org_is_missio ON public.missio_serve_form_config;
DROP TRIGGER IF EXISTS missio_serve_form_config_stamp ON public.missio_serve_form_config;
DROP TABLE IF EXISTS public.missio_serve_form_config;
DROP FUNCTION IF EXISTS public.missio_serve_form_config_stamp();
DROP FUNCTION IF EXISTS public.missio_serve_form_teams_ok(jsonb);

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_len,
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_availability_ok,
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_experience_ok,
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape;

ALTER TABLE public.missio_serve_submissions
  ALTER COLUMN availability SET NOT NULL,
  ALTER COLUMN experience SET NOT NULL,
  ALTER COLUMN in_house_church SET NOT NULL;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_check;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_time_ids_check
  CHECK (pg_catalog.cardinality(time_ids) BETWEEN 1 AND 8);

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_availability_check;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_availability_check
  CHECK (availability IN ('most_sundays', 'monthly', 'midweek', 'not_sure'));

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_experience_check;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_experience_check
  CHECK (experience IN ('yes', 'a_little', 'not_yet'));

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_house_shape CHECK (
    (in_house_church = true AND house_id IS NOT NULL)
    OR (in_house_church = false AND house_id IS NULL)
  );
