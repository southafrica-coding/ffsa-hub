-- ============================================================
-- FFSA Hub — Migration 457: Revoke anon's direct access to
-- public tables, views and sequences (keep the public
-- storefront reads only)
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 451–456 (all applied to prod by
-- 16:06 SAST on 30 Nov 2026). It changes grants on existing
-- objects only. It does not touch functions, policies, RLS,
-- storage, or default privileges (456 already removed anon
-- from postgres's default privileges for new tables and
-- sequences).
--
-- Numbered 457. No 457 file on origin/main (9dcb3404) or any
-- remote branch, and none in prod schema_migrations, checked
-- 30 Nov 2026. 438–443 are reserved for Operations; 445–450
-- for Gideon's Legal 370–375 renumber.
--
-- Production, recorded 30 Nov 2026 (Africa/Johannesburg), after
-- 456: anon had privileges on 237 tables, 6 views (all
-- security_invoker) and 8 sequences in public. No PUBLIC
-- entries. The exact prior ACL of each object is in
-- supabase/rollbacks/457_revoke_anon_table_grants.sql.
--
-- Who reads the database as anon: only the cookie client
-- (src/lib/supabase/server.ts, anon key) on public pages when
-- nobody is signed in. Every other public page and public API
-- uses the service-role client (createAdminClient /
-- storeAdminClient), which this migration does not affect.
-- The anon reads that remain, and why:
--
--   store_products, store_variants      SELECT (unchanged)
--     /store, /store/p/[slug], /api/store/{quote,checkout,
--     coupon/validate,preview,cover} via services/store.ts.
--     RLS: published products / active variants only.
--   equipment_products                  column SELECT (unchanged,
--     the 26 storefront columns; no table-level privileges)
--     /hire, /hire/c, /hire/p, /hire/request,
--     /api/public/hire-request via listProducts(listedOnly),
--     getProductBySlug. RLS: is_listed.
--   equipment_categories                SELECT
--     hire layout + pages, listCategories(visibleOnly).
--   equipment_settings                  SELECT
--     storefront quote VAT / waiver (getEquipmentSettings).
--   equipment_product_photos            SELECT
--     storefront photos (listProductPhotos). RLS: listed only.
--   equipment_kit_parts                 SELECT
--     kit availability (freeCountForKit).
--   equipment_related                   SELECT
--     "frequently rented with" on /hire/p (listRelatedIds).
--
-- For those seven the write privileges (INSERT, UPDATE, DELETE,
-- TRUNCATE, REFERENCES, TRIGGER, MAINTAIN) are revoked from
-- anon; SELECT stays. Everything else in public (tables, views,
-- sequences, including users) loses all anon privileges,
-- including any column privileges. PUBLIC is revoked too (a
-- no-op on prod today).
--
-- The loop is driven by the catalog at apply time, so any
-- object created after the 30 Nov scan is covered as well.
-- The final check raises (and the whole migration rolls back)
-- if anon can still reach any object outside the keep-list.
--
-- Requires PostgreSQL 17 (MAINTAIN privilege). Prod is 17.6.
-- Idempotent. Safe to run twice. One transaction.
-- ============================================================

BEGIN;

DO $migrate$
DECLARE
  -- Table-level SELECT kept for anon.
  keep_select text[] := ARRAY[
    'store_products',
    'store_variants',
    'equipment_categories',
    'equipment_settings',
    'equipment_product_photos',
    'equipment_kit_parts',
    'equipment_related'
  ];
  -- Column-level SELECT kept for anon (no table-level privilege).
  keep_columns text[] := ARRAY['equipment_products'];
  keep text[];
  r record;
  t text;
  leftover text;
BEGIN
  keep := keep_select || keep_columns;

  FOR r IN
    SELECT c.relname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
      AND (
        EXISTS (
          SELECT 1 FROM aclexplode(c.relacl) a
          WHERE a.grantee IN (0, 'anon'::regrole::oid)
        )
        OR EXISTS (
          SELECT 1
          FROM pg_attribute at, aclexplode(at.attacl) a
          WHERE at.attrelid = c.oid
            AND at.attnum > 0
            AND NOT at.attisdropped
            AND a.grantee IN (0, 'anon'::regrole::oid)
        )
      )
    ORDER BY c.relname
  LOOP
    IF r.relkind = 'S' THEN
      EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC, anon', r.relname);
    ELSIF r.relname = ANY (keep) THEN
      EXECUTE format(
        'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE public.%I FROM PUBLIC, anon',
        r.relname
      );
    ELSE
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', r.relname);
    END IF;
  END LOOP;

  -- The storefront reads. GRANT is a no-op where SELECT is
  -- already held (prod today), so the ACL order is unchanged.
  FOREACH t IN ARRAY keep_select LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE NOTICE '457 skipped missing table public.%', t;
    ELSE
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO anon', t);
    END IF;
  END LOOP;

  FOREACH t IN ARRAY keep_columns LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE NOTICE '457 skipped missing table public.%', t;
    ELSIF NOT has_any_column_privilege('anon', to_regclass(format('public.%I', t)), 'SELECT') THEN
      RAISE NOTICE '457: anon has no column SELECT on public.% (storefront reads will fail)', t;
    END IF;
  END LOOP;

  -- Nothing outside the keep-list may stay reachable by anon,
  -- and nothing in it may keep a write privilege.
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO leftover
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
    AND (
      CASE WHEN c.relkind = 'S' THEN
        has_sequence_privilege('anon', c.oid, 'USAGE, SELECT, UPDATE')
      ELSE
        has_table_privilege('anon', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        OR has_any_column_privilege('anon', c.oid, 'INSERT, UPDATE, REFERENCES')
        OR (NOT (c.relname = ANY (keep))
            AND has_any_column_privilege('anon', c.oid, 'SELECT'))
      END
    );

  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION '457: anon still has access to: %', leftover;
  END IF;
END
$migrate$;

COMMIT;
