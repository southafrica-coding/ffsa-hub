-- Disposable check for migration 513 (store_products.xero_item_code) and its
-- rollback. Not a migration. Stubs only what 513 touches (a store_products
-- table with RLS, prod's anon/authenticated grants and a cut-down copy of its
-- policies), then applies 513 twice, probes the CHECK and access, rolls back
-- twice, and re-applies. Run from the repo root. Never point this at a shared
-- or remote database.
--
--   dropdb --if-exists store_xero_item_code && createdb store_xero_item_code
--   psql -v ON_ERROR_STOP=1 -d store_xero_item_code -f supabase/tests/store_products_xero_item_code.sql
--
-- A FAIL case that does not fail raises, so ON_ERROR_STOP aborts the run.

\set ON_ERROR_STOP 1
SET client_min_messages = warning;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- store_can_manage()/store_can_view(): stand-ins keyed on a session setting.
CREATE FUNCTION public.store_can_manage() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT coalesce(current_setting('test.staff', true), '') = 'on' $$;
CREATE FUNCTION public.store_can_view() RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT public.store_can_manage() $$;
GRANT EXECUTE ON FUNCTION public.store_can_manage(), public.store_can_view() TO anon, authenticated;

-- Cut-down store_products as in 412 (same status check and published policy).
CREATE TABLE public.store_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  price_cents integer NOT NULL CHECK (price_cents >= 0)
);
ALTER TABLE public.store_products ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.store_products TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.store_products TO authenticated;
CREATE POLICY "store products: published are public" ON public.store_products
  FOR SELECT TO anon, authenticated USING (status = 'published' OR public.store_can_view());
CREATE POLICY "store products: staff update" ON public.store_products
  FOR UPDATE TO authenticated USING (public.store_can_manage()) WITH CHECK (public.store_can_manage());

-- Rows that exist before 513: they must come through untouched, code NULL.
INSERT INTO public.store_products (slug, title, status, price_cents) VALUES
  ('cap-brown', 'FFSA Cap – Brown', 'published', 25000),
  ('cap-cream', 'FFSA Cap – Cream / Navy', 'published', 25000),
  ('draft-thing', 'Draft', 'draft', 100);

-- ---- apply 513 twice (re-run safe) --------------------------------------
\i supabase/migrations/513_store_products_xero_item_code.sql
\i supabase/migrations/513_store_products_xero_item_code.sql

DO $$
DECLARE r record;
BEGIN
  SELECT data_type, is_nullable, column_default INTO r FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'store_products' AND column_name = 'xero_item_code';
  IF NOT FOUND THEN RAISE EXCEPTION 'FAIL: xero_item_code missing after 513'; END IF;
  IF r.data_type <> 'text' THEN RAISE EXCEPTION 'FAIL: type is %', r.data_type; END IF;
  IF r.is_nullable <> 'YES' THEN RAISE EXCEPTION 'FAIL: column is NOT NULL'; END IF;
  IF r.column_default IS NOT NULL THEN RAISE EXCEPTION 'FAIL: column has a default (%)', r.column_default; END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.store_products'::regclass
        AND conname = 'store_products_xero_item_code_check') <> 1 THEN
    RAISE EXCEPTION 'FAIL: expected exactly one store_products_xero_item_code_check'; END IF;
  IF col_description('public.store_products'::regclass,
       (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.store_products'::regclass AND attname = 'xero_item_code')) IS NULL
    THEN RAISE EXCEPTION 'FAIL: column comment missing'; END IF;
  IF (SELECT count(*) FROM public.store_products) <> 3 OR (SELECT count(xero_item_code) FROM public.store_products) <> 0 THEN
    RAISE EXCEPTION 'FAIL: 513 changed or seeded rows'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE tablename = 'store_products') <> 2 THEN
    RAISE EXCEPTION 'FAIL: 513 changed the policies'; END IF;
END $$;

-- ---- the CHECK ------------------------------------------------------------
-- Valid: NULL (default), a normal code, exactly 30 characters.
UPDATE public.store_products SET xero_item_code = 'STORE-CAP-BROWN' WHERE slug = 'cap-brown';
UPDATE public.store_products SET xero_item_code = NULL WHERE slug = 'cap-brown';
UPDATE public.store_products SET xero_item_code = repeat('A', 30) WHERE slug = 'cap-cream';
UPDATE public.store_products SET xero_item_code = 'STORE-CAP-CREAM' WHERE slug = 'cap-cream';

-- Invalid: each must be rejected with check_violation.
DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['', ' ', 'STORE-CAP ', ' STORE-CAP', E'STORE\n', repeat('A', 31)] LOOP
    BEGIN
      UPDATE public.store_products SET xero_item_code = v WHERE slug = 'cap-brown';
      RAISE EXCEPTION 'FAIL: % was accepted', quote_literal(v);
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  BEGIN
    INSERT INTO public.store_products (slug, title, price_cents, xero_item_code) VALUES ('bad', 'Bad', 1, '');
    RAISE EXCEPTION 'FAIL: blank code accepted on insert';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

-- ---- access: unchanged model ----------------------------------------------
-- anon reads the code on a published product (harmless, same as every column)
-- and sees nothing of drafts; a signed-in non-staff user cannot set it.
SET ROLE anon;
DO $$
BEGIN
  IF (SELECT xero_item_code FROM public.store_products WHERE slug = 'cap-cream') IS DISTINCT FROM 'STORE-CAP-CREAM'
    THEN RAISE EXCEPTION 'FAIL: anon should read the code on a published product'; END IF;
  IF (SELECT count(*) FROM public.store_products WHERE status = 'draft') <> 0
    THEN RAISE EXCEPTION 'FAIL: anon sees a draft'; END IF;
  BEGIN
    UPDATE public.store_products SET xero_item_code = 'X' WHERE slug = 'cap-cream';
    RAISE EXCEPTION 'FAIL: anon wrote the code';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SET ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  UPDATE public.store_products SET xero_item_code = 'HACK' WHERE slug = 'cap-cream';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: a non-staff user updated a product'; END IF;
  SET LOCAL test.staff = 'on';
  UPDATE public.store_products SET xero_item_code = 'STORE-YER-2026' WHERE slug = 'cap-cream';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: staff could not set the code'; END IF;
END $$;
RESET ROLE;

-- ---- roll back twice (idempotent) ------------------------------------------
\i supabase/rollbacks/513_store_products_xero_item_code.sql
\i supabase/rollbacks/513_store_products_xero_item_code.sql

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'store_products' AND column_name = 'xero_item_code')
    THEN RAISE EXCEPTION 'FAIL: rollback left the column'; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'store_products_xero_item_code_check')
    THEN RAISE EXCEPTION 'FAIL: rollback left the constraint'; END IF;
  IF (SELECT count(*) FROM public.store_products) <> 3
    THEN RAISE EXCEPTION 'FAIL: rollback lost product rows'; END IF;
END $$;

-- ---- Backend's original proposal (column only, no CHECK) was applied first:
-- 513 must still end with the constraint, and keep the codes already set.
ALTER TABLE public.store_products ADD COLUMN IF NOT EXISTS xero_item_code text;
UPDATE public.store_products SET xero_item_code = 'STORE-CAP-BROWN' WHERE slug = 'cap-brown';
\i supabase/migrations/513_store_products_xero_item_code.sql
DO $$
BEGIN
  IF (SELECT xero_item_code FROM public.store_products WHERE slug = 'cap-brown') <> 'STORE-CAP-BROWN'
    THEN RAISE EXCEPTION 'FAIL: re-apply lost a code'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'store_products_xero_item_code_check')
    THEN RAISE EXCEPTION 'FAIL: constraint missing after re-apply over an existing column'; END IF;
END $$;

-- A pre-existing padded code makes 513 fail loudly (its COMMIT then rolls the
-- aborted transaction back), not silently pass. The one expected ERROR below.
\i supabase/rollbacks/513_store_products_xero_item_code.sql
ALTER TABLE public.store_products ADD COLUMN xero_item_code text;
UPDATE public.store_products SET xero_item_code = 'PADDED ' WHERE slug = 'cap-brown';
\set ON_ERROR_STOP 0
\i supabase/migrations/513_store_products_xero_item_code.sql
\set ON_ERROR_STOP 1
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'store_products_xero_item_code_check')
    THEN RAISE EXCEPTION 'FAIL: constraint present despite a padded code'; END IF;
END $$;

SELECT 'store_products_xero_item_code: all checks passed' AS result;
