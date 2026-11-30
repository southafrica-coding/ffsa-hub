-- ============================================================
-- FFSA Hub — Migration 460: Missio Planning Center team map
-- ============================================================
-- Single-row public.missio_pco_config (service_type_id, default
-- 1846441 = Missio Sunday Service) plus public.missio_pco_team_map,
-- which maps Hub serve-team slugs (src/lib/missio/serve-teams.ts)
-- to Planning Center Services team names. Worship Team, Service
-- Leaders and Host are PCO-only (hub_team_id NULL, is_public false).
-- is_public defaults to false, matching the loader: unconfigured
-- or newly inserted teams stay private until an admin sets them.
--
-- The unique index, ON CONFLICT target and not-blank CHECK use
-- the same normalisation as the Sundays loader
-- (normalizePcoTeamName): strip a trailing "(...)", collapse
-- whitespace, btrim, lower-case. Collapse happens before trim
-- so a leading or trailing tab normalises the same as "Ushers".
-- "Ushers" and "Ushers (Team 1)" cannot both be stored, and a
-- name that is only "(...)" is rejected.
--
-- Numbered 460. 459 is on origin/main (141168ac, #790) and was
-- applied to prod at 21:56 SAST on 30 Nov 2026. No 460 file on
-- origin/main or any remote branch. The 460 tables do not exist
-- on prod.
--
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 459. It only creates two new tables.
--
-- Access model
--   * anon / PUBLIC: no table privileges and no policies. The
--     Sundays loader reads through the service-role client.
--     This keeps 457's "anon reaches only the 8 storefront
--     objects" expectation, and adds no functions, so 459's
--     end-of-migration EXECUTE check is unaffected.
--   * authenticated: SELECT, INSERT, UPDATE, DELETE, gated by
--     RLS: admins only, via (SELECT public.is_admin()) (458
--     initplan convention). service_role (BYPASSRLS) has ALL.
--
-- No secrets, no person data, no FK to a serve-teams table
-- (the slugs live in TypeScript, not Postgres).
-- Seed is idempotent (ON CONFLICT DO NOTHING) so a re-apply
-- does not overwrite later admin edits.
--
-- Rollback: supabase/rollbacks/460_missio_pco_team_map.sql
-- Idempotent. Safe to run twice. One transaction.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';

-- ────────────────────────────────────────────────────────────
-- 1. Config (exactly one row)
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.missio_pco_config (
  id               boolean PRIMARY KEY DEFAULT true CHECK (id),
  service_type_id  text NOT NULL DEFAULT '1846441'
                   CONSTRAINT missio_pco_config_service_type_id_digits
                   CHECK (service_type_id ~ '^[0-9]+$'),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid NULL REFERENCES auth.users (id) ON DELETE SET NULL
);

COMMENT ON TABLE public.missio_pco_config IS
  'Single-row Missio Planning Center Services settings (id = true). service_type_id default 1846441 is Missio Sunday Service. The Sundays loader reads this via the service role; anon has no direct access.';
COMMENT ON COLUMN public.missio_pco_config.service_type_id IS
  'Planning Center Services service type id. Digits only.';

DROP TRIGGER IF EXISTS set_updated_at ON public.missio_pco_config;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.missio_pco_config
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.missio_pco_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage missio PCO config" ON public.missio_pco_config;
CREATE POLICY "Admins manage missio PCO config"
  ON public.missio_pco_config
  FOR ALL
  TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

REVOKE ALL ON TABLE public.missio_pco_config FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.missio_pco_config TO authenticated;
GRANT ALL ON TABLE public.missio_pco_config TO service_role;

INSERT INTO public.missio_pco_config (id, service_type_id)
VALUES (true, '1846441')
ON CONFLICT (id) DO NOTHING;

-- ────────────────────────────────────────────────────────────
-- 2. Team map
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.missio_pco_team_map (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_team_id    text NULL,
  pco_team_name  text NOT NULL
                 CONSTRAINT missio_pco_team_map_pco_team_name_not_blank
                 CHECK (btrim(pco_team_name) <> ''),
  pco_team_id    text NULL
                 CONSTRAINT missio_pco_team_map_pco_team_id_digits
                 CHECK (pco_team_id IS NULL OR pco_team_id ~ '^[0-9]+$'),
  is_public      boolean NOT NULL DEFAULT false,
  sort           integer NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Unique when present. Several PCO-only rows may all have NULL.
CREATE UNIQUE INDEX IF NOT EXISTS missio_pco_team_map_hub_team_id_key
  ON public.missio_pco_team_map (hub_team_id)
  WHERE hub_team_id IS NOT NULL;

-- Same normalisation as normalizePcoTeamName in
-- src/lib/missio/serve-join/pco-services.ts, and the conflict
-- target for the idempotent seed (covers NULL hub_team_id rows).
-- DROP first so a re-apply upgrades a draft that still indexed
-- only lower(btrim(pco_team_name)).
DROP INDEX IF EXISTS public.missio_pco_team_map_pco_team_name_ci_key;
CREATE UNIQUE INDEX missio_pco_team_map_pco_team_name_ci_key
  ON public.missio_pco_team_map (
    lower(btrim(regexp_replace(regexp_replace(pco_team_name, '\s*\([^)]*\)\s*$', ''), '\s+', ' ', 'g')))
  );

ALTER TABLE public.missio_pco_team_map
  ALTER COLUMN is_public SET DEFAULT false;

-- Reject names that are empty after the loader normalisation
-- ('(Team 1)', '()', '  (x)  '). The raw btrim CHECK above is
-- kept as a first pass. DROP/ADD so a re-apply over 44fdcc4d
-- adds the constraint.
ALTER TABLE public.missio_pco_team_map
  DROP CONSTRAINT IF EXISTS missio_pco_team_map_pco_team_name_normalised_not_blank;
ALTER TABLE public.missio_pco_team_map
  ADD CONSTRAINT missio_pco_team_map_pco_team_name_normalised_not_blank
  CHECK (
    lower(btrim(regexp_replace(regexp_replace(pco_team_name, '\s*\([^)]*\)\s*$', ''), '\s+', ' ', 'g'))) <> ''
  );

COMMENT ON TABLE public.missio_pco_team_map IS
  'Maps Hub serve-team slugs (src/lib/missio/serve-teams.ts) to Planning Center Services team names. hub_team_id NULL means a PCO-only team. pco_team_id, when set, pins a PCO team id and wins over the name.';
COMMENT ON COLUMN public.missio_pco_team_map.hub_team_id IS
  'Serve-form slug (tech-team, setup-and-set-down, …), or NULL for a PCO-only team. Not a foreign key: serve-teams is a TypeScript module, not a table.';
COMMENT ON COLUMN public.missio_pco_team_map.pco_team_name IS
  'Planning Center team name. Uniqueness, the not-blank CHECK and loader matching all strip a trailing "(...)", collapse whitespace, trim and ignore case.';
COMMENT ON COLUMN public.missio_pco_team_map.pco_team_id IS
  'Optional pinned Planning Center team id (digits only). Wins over the name when set.';
COMMENT ON COLUMN public.missio_pco_team_map.is_public IS
  'Whether the team may be shown on public surfaces. Defaults to false. Worship Team, Service Leaders and Host are false.';

DROP TRIGGER IF EXISTS set_updated_at ON public.missio_pco_team_map;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.missio_pco_team_map
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.missio_pco_team_map ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage missio PCO team map" ON public.missio_pco_team_map;
CREATE POLICY "Admins manage missio PCO team map"
  ON public.missio_pco_team_map
  FOR ALL
  TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

REVOKE ALL ON TABLE public.missio_pco_team_map FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.missio_pco_team_map TO authenticated;
GRANT ALL ON TABLE public.missio_pco_team_map TO service_role;

-- kids-church uses the live PCO name 'Kids Ministry' (the Hub
-- serve-teams label is still 'Kids Church'). Worship Team,
-- Service Leaders and Host are PCO-only and not public.
INSERT INTO public.missio_pco_team_map (hub_team_id, pco_team_name, is_public, sort)
VALUES
  ('tech-team',           'Audio/Visual',         true,  1),
  ('setup-and-set-down',  'Setup/Teardown Team',  true,  2),
  ('welcoming',           'Ushers',               true,  3),
  ('kids-church',         'Kids Ministry',        true,  4),
  ('intercession',        'Intercession',         true,  5),
  ('hospitality',         'Hospitality',          true,  6),
  (NULL,                  'Worship Team',         false, 7),
  (NULL,                  'Service Leaders',      false, 8),
  (NULL,                  'Host',                 false, 9)
ON CONFLICT (lower(btrim(regexp_replace(regexp_replace(pco_team_name, '\s*\([^)]*\)\s*$', ''), '\s+', ' ', 'g')))) DO NOTHING;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT service_type_id FROM public.missio_pco_config;     -- 1846441
--   SELECT hub_team_id, pco_team_name, is_public, sort
--     FROM public.missio_pco_team_map ORDER BY sort;          -- 9 rows
--   SELECT relname, relrowsecurity
--     FROM pg_class WHERE relname IN ('missio_pco_config','missio_pco_team_map');
--   -- anon has no table privilege on either; a non-admin
--   -- authenticated user sees 0 rows; an admin can read and write.
-- ============================================================
