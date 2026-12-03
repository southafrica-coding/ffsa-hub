-- ============================================================
-- HULC seed: first national admins — NOT APPLIED
-- ============================================================
-- Not a migration. Run only with Jack's OK, after 479 is applied.
-- Grants national_admin (scope national) to the first three HULC
-- national admins named in the plan (§5, recommendation accepted
-- by Jack on 2 Dec 2026): TJ, Chandré and Ashlyn.
--
-- JACK FILLS IN: replace each <...> placeholder below with that
-- person's Hub login email (their existing public.users row; if
-- they have no Hub account yet, invite them first). No real
-- emails, phones or user ids are kept in the repo.
--
-- Safety:
--   * Refuses to run while any placeholder is left.
--   * Refuses to run if an email does not match exactly one
--     active Hub user.
--   * Idempotent: an existing live national_admin grant is kept
--     (hulc_roles_live_uidx; ON CONFLICT DO NOTHING).
--   * granted_by is NULL (seed); note says who it is for.
-- ============================================================

BEGIN;

CREATE TEMP TABLE hulc_seed_national_admins (label text, email text) ON COMMIT DROP;
INSERT INTO hulc_seed_national_admins (label, email) VALUES
  ('TJ',      '<TJ_HUB_EMAIL>'),
  ('Chandré', '<CHANDRE_HUB_EMAIL>'),
  ('Ashlyn',  '<ASHLYN_HUB_EMAIL>');

DO $$
DECLARE
  rec record;
  n   integer;
BEGIN
  IF EXISTS (SELECT 1 FROM hulc_seed_national_admins WHERE email LIKE '<%>') THEN
    RAISE EXCEPTION 'Fill in the placeholder emails before running this seed';
  END IF;
  FOR rec IN SELECT * FROM hulc_seed_national_admins LOOP
    SELECT count(*) INTO n
    FROM public.users u
    WHERE lower(u.email) = lower(btrim(rec.email))
      AND u.is_active IS NOT FALSE;
    IF n <> 1 THEN
      RAISE EXCEPTION '% (%): expected exactly one active Hub user, found %', rec.label, rec.email, n;
    END IF;
  END LOOP;
END $$;

INSERT INTO public.hulc_roles (user_id, role, scope_type, note)
SELECT u.id, 'national_admin', 'national', 'First HULC national admin (' || s.label || '), seed 02'
FROM hulc_seed_national_admins s
JOIN public.users u ON lower(u.email) = lower(btrim(s.email)) AND u.is_active IS NOT FALSE
ON CONFLICT DO NOTHING;

COMMIT;
