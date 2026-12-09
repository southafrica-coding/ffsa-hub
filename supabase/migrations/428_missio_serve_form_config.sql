-- 428 Missio serve form config
--
-- One row per org. Pastors edit the public /serve/missio/join form from
-- /missio/volunteers/form: title, intro, optional questions, and teams.
-- Team ids are stable slugs so served_before keys and past sign-ups keep
-- matching when a label changes. Hide is not delete.
--
-- No seed rows. The app falls back to src/lib/missio/serve-teams.ts when
-- this table is missing or the org has no row.
--
-- Also relaxes a few missio_serve_submissions checks so a sign-up can omit
-- questions the pastor has turned off. Existing rows stay valid.

-- ────────────────────────────────────────────────────────────
-- 1. Table
-- ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.missio_serve_form_teams_ok(teams jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT
    jsonb_typeof(teams) = 'array'
    AND jsonb_array_length(teams) BETWEEN 1 AND 24
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(teams) AS t(elem)
      WHERE jsonb_typeof(elem) IS DISTINCT FROM 'object'
         OR jsonb_typeof(elem->'id') IS DISTINCT FROM 'string'
         OR jsonb_typeof(elem->'label') IS DISTINCT FROM 'string'
         OR jsonb_typeof(elem->'sort') IS DISTINCT FROM 'number'
         OR jsonb_typeof(elem->'hidden') IS DISTINCT FROM 'boolean'
         OR NOT ((elem->>'id') ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
         OR char_length(elem->>'id') NOT BETWEEN 2 AND 64
         OR char_length(btrim(elem->>'label')) NOT BETWEEN 1 AND 80
         OR (
           elem ? 'description'
           AND (
             jsonb_typeof(elem->'description') IS DISTINCT FROM 'string'
             OR char_length(elem->>'description') > 200
           )
         )
    )
    AND (
      SELECT count(DISTINCT elem->>'id') = count(*)
      FROM jsonb_array_elements(teams) AS t(elem)
    );
$$;

REVOKE ALL ON FUNCTION public.missio_serve_form_teams_ok(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.missio_serve_form_teams_ok(jsonb) TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.missio_serve_form_config (
  org_id      uuid PRIMARY KEY REFERENCES public.organisations (id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  intro       text NOT NULL CHECK (char_length(btrim(intro)) BETWEEN 1 AND 2000),
  questions   jsonb NOT NULL,
  teams       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT missio_serve_form_config_questions_shape CHECK (
    jsonb_typeof(questions) = 'object'
    AND jsonb_typeof(questions->'family') = 'boolean'
    AND jsonb_typeof(questions->'houseChurch') = 'boolean'
    AND jsonb_typeof(questions->'availability') = 'boolean'
    AND jsonb_typeof(questions->'servedBefore') = 'boolean'
  ),
  CONSTRAINT missio_serve_form_config_teams_shape CHECK (
    public.missio_serve_form_teams_ok(teams)
  )
);

CREATE INDEX IF NOT EXISTS missio_serve_form_config_updated_idx
  ON public.missio_serve_form_config (updated_at DESC);

COMMENT ON TABLE public.missio_serve_form_config IS
  'Per-org public serve form settings. No seed rows. Pastors write; the public form reads via the service role and falls back to serve-teams.ts.';
COMMENT ON COLUMN public.missio_serve_form_config.teams IS
  'Array of { id, label, description, sort, hidden }. Ids are stable slugs and must not change when a label is renamed.';
COMMENT ON COLUMN public.missio_serve_form_config.questions IS
  'Booleans: family, houseChurch, availability, servedBefore. Off means the public form omits that question.';

CREATE OR REPLACE FUNCTION public.missio_serve_form_config_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'org_id cannot change' USING ERRCODE = '22023';
  END IF;
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.missio_serve_form_config_stamp() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS missio_serve_form_config_stamp ON public.missio_serve_form_config;
CREATE TRIGGER missio_serve_form_config_stamp
  BEFORE INSERT OR UPDATE ON public.missio_serve_form_config
  FOR EACH ROW EXECUTE FUNCTION public.missio_serve_form_config_stamp();

-- Reuse 426's org check: this table is Missio-only.
DROP TRIGGER IF EXISTS missio_serve_form_config_org_is_missio ON public.missio_serve_form_config;
CREATE TRIGGER missio_serve_form_config_org_is_missio
  BEFORE INSERT OR UPDATE OF org_id ON public.missio_serve_form_config
  FOR EACH ROW EXECUTE FUNCTION public.missio_serve_join_org_is_missio();

-- ────────────────────────────────────────────────────────────
-- 2. Optional questions may be omitted on a new sign-up
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.missio_serve_submissions
  ALTER COLUMN availability DROP NOT NULL,
  ALTER COLUMN experience DROP NOT NULL,
  ALTER COLUMN in_house_church DROP NOT NULL;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_check;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_len;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_time_ids_len
  CHECK (pg_catalog.cardinality(time_ids) BETWEEN 0 AND 8);

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_availability_check;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_availability_ok;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_availability_ok
  CHECK (availability IS NULL OR availability IN ('most_sundays', 'monthly', 'midweek', 'not_sure'));

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_experience_check;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_experience_ok;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_experience_ok
  CHECK (experience IS NULL OR experience IN ('yes', 'a_little', 'not_yet'));

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape;

ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_house_shape CHECK (
    (in_house_church IS NULL AND house_id IS NULL)
    OR (in_house_church = true AND house_id IS NOT NULL)
    OR (in_house_church = false AND house_id IS NULL)
  );

-- ────────────────────────────────────────────────────────────
-- 3. RLS — org-scoped pastor (leader) read/write; no anon
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.missio_serve_form_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_serve_form_config FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.missio_serve_form_config FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.missio_serve_form_config TO authenticated;
GRANT ALL ON TABLE public.missio_serve_form_config TO service_role;

DROP POLICY IF EXISTS "Missio pastors read serve form config" ON public.missio_serve_form_config;
CREATE POLICY "Missio pastors read serve form config"
  ON public.missio_serve_form_config FOR SELECT
  TO authenticated
  USING (
    public.has_org_role_id(org_id, ARRAY['pastor'])
    AND org_id = (SELECT o.id FROM public.organisations o WHERE o.slug = 'missio')
  );

DROP POLICY IF EXISTS "Missio pastors add serve form config" ON public.missio_serve_form_config;
CREATE POLICY "Missio pastors add serve form config"
  ON public.missio_serve_form_config FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_org_role_id(org_id, ARRAY['pastor'])
    AND org_id = (SELECT o.id FROM public.organisations o WHERE o.slug = 'missio')
  );

DROP POLICY IF EXISTS "Missio pastors change serve form config" ON public.missio_serve_form_config;
CREATE POLICY "Missio pastors change serve form config"
  ON public.missio_serve_form_config FOR UPDATE
  TO authenticated
  USING (
    public.has_org_role_id(org_id, ARRAY['pastor'])
    AND org_id = (SELECT o.id FROM public.organisations o WHERE o.slug = 'missio')
  )
  WITH CHECK (
    public.has_org_role_id(org_id, ARRAY['pastor'])
    AND org_id = (SELECT o.id FROM public.organisations o WHERE o.slug = 'missio')
  );
