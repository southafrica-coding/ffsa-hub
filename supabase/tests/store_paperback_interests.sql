-- Disposable check for migration 514 (store_paperback_interests) and its
-- rollback. Not a migration. Stubs only what 514 touches (store_products with
-- its published policy, store_can_view() as a session-keyed stand-in, and the
-- anon/authenticated/service_role roles), applies 514 twice, probes the
-- constraints, RLS and grants, rolls back twice, and re-applies. Run from the
-- repo root. Never point this at a shared or remote database.
--
--   dropdb --if-exists store_paperback_interests && createdb store_paperback_interests
--   psql -v ON_ERROR_STOP=1 -d store_paperback_interests -f supabase/tests/store_paperback_interests.sql
--
-- A FAIL case that does not fail raises, so ON_ERROR_STOP aborts the run.

\set ON_ERROR_STOP 1
SET client_min_messages = warning;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Worst case for "default privileges": new public tables are granted to anon
-- too (what supabase_admin-created tables get on Supabase). 514 must revoke it.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

-- store_can_view(): stand-in keyed on a session setting (prod: store.view,
-- store.manage or admin). Executable by anon/authenticated as on prod.
CREATE FUNCTION public.store_can_view() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT coalesce(current_setting('test.staff', true), '') = 'on' $$;
GRANT EXECUTE ON FUNCTION public.store_can_view() TO anon, authenticated, service_role;

-- Cut-down store_products as in 412.
CREATE TABLE public.store_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived'))
);
ALTER TABLE public.store_products ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.store_products TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.store_products TO authenticated;
CREATE POLICY "store products: published are public" ON public.store_products
  FOR SELECT TO anon, authenticated USING (status = 'published' OR public.store_can_view());
INSERT INTO public.store_products (slug, title, status) VALUES
  ('yearendreview2026', 'Year-End Review 2026', 'published'),
  ('other-thing', 'Other', 'published');

-- ---- apply 514 twice (re-run safe) --------------------------------------
\i supabase/migrations/514_store_paperback_interests.sql
\i supabase/migrations/514_store_paperback_interests.sql

DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.store_paperback_interests'::regclass)
    THEN RAISE EXCEPTION 'FAIL: RLS is off'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE tablename = 'store_paperback_interests') <> 1
    OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'store_paperback_interests'
                    AND cmd = 'SELECT' AND roles = '{authenticated}')
    THEN RAISE EXCEPTION 'FAIL: expected exactly one SELECT policy TO authenticated'; END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.store_paperback_interests'::regclass AND contype = 'c') <> 3
    THEN RAISE EXCEPTION 'FAIL: expected exactly 3 CHECK constraints'; END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.store_paperback_interests'::regclass AND contype = 'u') <> 1
    THEN RAISE EXCEPTION 'FAIL: expected exactly one unique constraint'; END IF;
  IF (SELECT count(*) FROM pg_indexes WHERE tablename = 'store_paperback_interests'
        AND indexname = 'store_paperback_interests_product_created_idx') <> 1
    THEN RAISE EXCEPTION 'FAIL: product/created_at index missing'; END IF;
  -- Grants: anon nothing; authenticated SELECT only; service_role everything.
  IF EXISTS (SELECT 1 FROM information_schema.role_table_grants
              WHERE table_name = 'store_paperback_interests' AND grantee IN ('anon', 'PUBLIC'))
    THEN RAISE EXCEPTION 'FAIL: anon/PUBLIC has a table grant'; END IF;
  IF (SELECT array_agg(privilege_type::text ORDER BY privilege_type::text) FROM information_schema.role_table_grants
       WHERE table_name = 'store_paperback_interests' AND grantee = 'authenticated') IS DISTINCT FROM ARRAY['SELECT']
    THEN RAISE EXCEPTION 'FAIL: authenticated should have SELECT only'; END IF;
  IF NOT has_table_privilege('service_role', 'public.store_paperback_interests', 'INSERT')
    OR NOT has_table_privilege('service_role', 'public.store_paperback_interests', 'SELECT')
    OR NOT has_table_privilege('service_role', 'public.store_paperback_interests', 'DELETE')
    THEN RAISE EXCEPTION 'FAIL: service_role lost access'; END IF;
END $$;

-- ---- constraints (as the table owner / service role would hit them) --------
SET ROLE service_role;
INSERT INTO public.store_paperback_interests (product_id, name, email, source)
  SELECT id, 'Ada Lovelace', 'ada@example.com', 'share' FROM public.store_products WHERE slug = 'yearendreview2026';
-- Same email on a different product is fine.
INSERT INTO public.store_paperback_interests (product_id, name, email)
  SELECT id, 'Ada Lovelace', 'ada@example.com' FROM public.store_products WHERE slug = 'other-thing';

DO $$
DECLARE pid uuid; v text;
BEGIN
  SELECT id INTO pid FROM public.store_products WHERE slug = 'yearendreview2026';

  -- Duplicate (product, email): unique_violation (23505), what the app reads as "already".
  BEGIN
    INSERT INTO public.store_paperback_interests (product_id, name, email) VALUES (pid, 'Someone Else', 'ada@example.com');
    RAISE EXCEPTION 'FAIL: duplicate product+email accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- Upper-case / padded / odd emails: check_violation.
  FOREACH v IN ARRAY ARRAY['Ada@Example.com', 'ADA@EXAMPLE.COM', ' ada2@example.com', 'ada3@example.com ',
                           'a b@example.com', E'ada4@example.com\n', 'no-at-sign', '@example.com', 'ab',
                           repeat('a', 250) || '@x.co'] LOOP
    BEGIN
      INSERT INTO public.store_paperback_interests (product_id, name, email) VALUES (pid, 'Test', v);
      RAISE EXCEPTION 'FAIL: email % was accepted', quote_literal(v);
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  -- Longest allowed email (254) is accepted.
  INSERT INTO public.store_paperback_interests (product_id, name, email)
    VALUES (pid, 'Long', repeat('a', 248) || '@x.com');
  DELETE FROM public.store_paperback_interests WHERE name = 'Long';

  -- Names: blank, padded, too long.
  FOREACH v IN ARRAY ARRAY['', ' ', ' Ada', 'Ada ', repeat('n', 121)] LOOP
    BEGIN
      INSERT INTO public.store_paperback_interests (product_id, name, email) VALUES (pid, v, 'name-test@example.com');
      RAISE EXCEPTION 'FAIL: name % was accepted', quote_literal(v);
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  INSERT INTO public.store_paperback_interests (product_id, name, email) VALUES (pid, repeat('n', 120), 'name-ok@example.com');
  DELETE FROM public.store_paperback_interests WHERE email = 'name-ok@example.com';

  -- Source: NULL or 1..64 characters.
  FOREACH v IN ARRAY ARRAY['', repeat('s', 65)] LOOP
    BEGIN
      INSERT INTO public.store_paperback_interests (product_id, name, email, source) VALUES (pid, 'Test', 'src-test@example.com', v);
      RAISE EXCEPTION 'FAIL: source % was accepted', quote_literal(v);
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  INSERT INTO public.store_paperback_interests (product_id, name, email, source) VALUES (pid, 'Test', 'src-ok@example.com', repeat('s', 64));
  DELETE FROM public.store_paperback_interests WHERE email = 'src-ok@example.com';

  -- Unknown product: foreign_key_violation.
  BEGIN
    INSERT INTO public.store_paperback_interests (product_id, name, email) VALUES (gen_random_uuid(), 'Test', 'fk@example.com');
    RAISE EXCEPTION 'FAIL: orphan product_id accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- Defaults.
  IF (SELECT count(*) FROM public.store_paperback_interests WHERE id IS NOT NULL AND created_at IS NOT NULL) <> 2
    THEN RAISE EXCEPTION 'FAIL: expected 2 rows with id and created_at defaults'; END IF;
END $$;
RESET ROLE;

-- ---- RLS and grants ---------------------------------------------------------
SET ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM count(*) FROM public.store_paperback_interests;
    RAISE EXCEPTION 'FAIL: anon could select';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.store_paperback_interests (product_id, name, email)
      SELECT id, 'Anon', 'anon@example.com' FROM public.store_products WHERE slug = 'yearendreview2026';
    RAISE EXCEPTION 'FAIL: anon could insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Even with the staff flag set, anon has no privilege at all.
  PERFORM set_config('test.staff', 'on', true);
  BEGIN
    PERFORM count(*) FROM public.store_paperback_interests;
    RAISE EXCEPTION 'FAIL: anon could select as "staff"';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- Signed in, not staff: the grant lets the query run, RLS returns nothing.
SET ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.store_paperback_interests;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: non-staff authenticated saw % rows', n; END IF;
END $$;
RESET ROLE;

-- Store staff (store_can_view() true): sees every row.
SET ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('test.staff', 'on', true);
  SELECT count(*) INTO n FROM public.store_paperback_interests;
  IF n <> 2 THEN RAISE EXCEPTION 'FAIL: staff should see 2 rows, saw %', n; END IF;
  -- The embedded store_products(title) the staff list selects is readable.
  IF (SELECT count(*) FROM public.store_paperback_interests i JOIN public.store_products p ON p.id = i.product_id) <> 2
    THEN RAISE EXCEPTION 'FAIL: staff cannot join to store_products'; END IF;
END $$;
RESET ROLE;

-- Authenticated (staff or not) can never write.
SET ROLE authenticated;
DO $$
DECLARE staff text;
BEGIN
  FOREACH staff IN ARRAY ARRAY['', 'on'] LOOP
    PERFORM set_config('test.staff', staff, true);
    BEGIN
      INSERT INTO public.store_paperback_interests (product_id, name, email)
        SELECT id, 'Auth', 'auth@example.com' FROM public.store_products WHERE slug = 'yearendreview2026';
      RAISE EXCEPTION 'FAIL: authenticated (staff=%) could insert', staff;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      UPDATE public.store_paperback_interests SET name = 'Hacked';
      RAISE EXCEPTION 'FAIL: authenticated (staff=%) could update', staff;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      DELETE FROM public.store_paperback_interests;
      RAISE EXCEPTION 'FAIL: authenticated (staff=%) could delete', staff;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;
RESET ROLE;

-- Service role (BYPASSRLS) reads and writes regardless of staff status.
SET ROLE service_role;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.store_paperback_interests) <> 2 THEN RAISE EXCEPTION 'FAIL: service_role cannot read all rows'; END IF;
END $$;
RESET ROLE;

-- ---- cascade: deleting a product removes its interest rows -------------------
DELETE FROM public.store_products WHERE slug = 'other-thing';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.store_paperback_interests) <> 1
    THEN RAISE EXCEPTION 'FAIL: product delete did not cascade (or removed too much)'; END IF;
END $$;

-- ---- 514 over a table created by hand from the proposal ----------------------
-- (same names, anon granted, no policy): re-applying must converge to the same state.
DROP TABLE public.store_paperback_interests;
CREATE TABLE public.store_paperback_interests (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.store_products(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  email       text not null check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  source      text check (source is null or char_length(source) <= 64),
  created_at  timestamptz not null default now(),
  unique (product_id, email)
);
GRANT SELECT ON public.store_paperback_interests TO anon;
\i supabase/migrations/514_store_paperback_interests.sql
DO $$
BEGIN
  IF has_table_privilege('anon', 'public.store_paperback_interests', 'SELECT')
    THEN RAISE EXCEPTION 'FAIL: re-apply left anon SELECT'; END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.store_paperback_interests'::regclass AND contype = 'c') <> 3
    OR (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.store_paperback_interests'::regclass AND contype = 'u') <> 1
    THEN RAISE EXCEPTION 'FAIL: hand-made table did not converge to 3 checks + 1 unique'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE tablename = 'store_paperback_interests') <> 1
    THEN RAISE EXCEPTION 'FAIL: policy missing after re-apply'; END IF;
END $$;

-- A pre-existing bad row (upper-case email) makes 514 fail loudly, not silently
-- pass. The one expected ERROR below; the transaction's COMMIT then rolls it back.
-- (the hand-made table's own check already rejects it, so drop that check first)
ALTER TABLE public.store_paperback_interests DROP CONSTRAINT store_paperback_interests_email_check;
INSERT INTO public.store_paperback_interests (product_id, name, email)
  SELECT id, 'Bad Row', 'MixedCase@Example.com' FROM public.store_products WHERE slug = 'yearendreview2026';
\set ON_ERROR_STOP 0
\i supabase/migrations/514_store_paperback_interests.sql
\set ON_ERROR_STOP 1
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'store_paperback_interests_email_check')
    THEN RAISE EXCEPTION 'FAIL: email check present despite a bad existing row'; END IF;
END $$;
DELETE FROM public.store_paperback_interests;

-- ---- roll back twice (idempotent) ---------------------------------------------
\i supabase/rollbacks/514_store_paperback_interests.sql
\i supabase/rollbacks/514_store_paperback_interests.sql

DO $$
BEGIN
  IF to_regclass('public.store_paperback_interests') IS NOT NULL
    THEN RAISE EXCEPTION 'FAIL: rollback left the table'; END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'store_paperback_interests')
    THEN RAISE EXCEPTION 'FAIL: rollback left a policy'; END IF;
  IF (SELECT count(*) FROM public.store_products) <> 1
    THEN RAISE EXCEPTION 'FAIL: rollback touched store_products'; END IF;
END $$;

-- And 514 applies cleanly again after a rollback.
\i supabase/migrations/514_store_paperback_interests.sql
DO $$
BEGIN
  IF to_regclass('public.store_paperback_interests') IS NULL THEN RAISE EXCEPTION 'FAIL: re-apply after rollback failed'; END IF;
END $$;

SELECT 'store_paperback_interests: all checks passed' AS result;
