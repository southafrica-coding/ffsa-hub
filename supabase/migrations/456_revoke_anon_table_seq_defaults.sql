-- ============================================================
-- FFSA Hub — Migration 456: Revoke anon (and PUBLIC) from
-- default privileges on future tables and sequences in public
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 451–455. It only changes default
-- privileges for new tables and sequences created by postgres
-- (and supabase_admin, if permitted). It does not change
-- grants on existing objects.
--
-- Numbered 456, stacked on 455 (auth checks) on
-- fix/definer-hardening-followups-v2, after hotfix 454
-- (c0f03a1d) and 453. 438–443 are reserved for Operations;
-- 445–450 are reserved for Gideon's Legal 370–375 renumber.
-- 451 and 452 are on main (#782) and were applied to prod at
-- 14:42 SAST on 30 Nov 2026. 454 is the frozen outreach
-- budget-sync DEFINER hotfix. No 456 file on origin/main or
-- the frozen hotfix, checked 30 Nov 2026.
--
-- Production pg_default_acl in public, recorded 30 Nov 2026
-- (Africa/Johannesburg) after 451 and 452:
--
--   tables,    FOR ROLE postgres:
--     {postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
--   sequences, FOR ROLE postgres:
--     {postgres=rwU/postgres,anon=rwU/postgres,authenticated=rwU/postgres,service_role=rwU/postgres}
--   tables and sequences FOR ROLE supabase_admin: the same
--     privilege set, grantor supabase_admin.
--   functions FOR ROLE postgres were already tightened by 452
--     ({postgres=X/postgres,service_role=X/postgres}); this
--     migration does not touch function defaults.
--
-- Keep authenticated and service_role as they are (RLS gates
-- authenticated table access). Revoke anon, and PUBLIC if a
-- PUBLIC entry is present. Do not add PUBLIC.
--
-- supabase_admin is attempted in an exception block; a
-- NOTICE is expected if postgres cannot alter those entries
-- (same pattern as 452).
--
-- Informational, not changed by this migration: on prod as of
-- 30 Nov 2026, anon currently has table privileges on 237
-- public tables, 6 views, and 8 sequences. Almost all of
-- those tables are SELECT, INSERT, UPDATE, DELETE. Notable
-- exceptions: public.users (SELECT only), store_products and
-- store_variants (SELECT only), equipment_products (no
-- SELECT), reference_requests (no SELECT). Tightening those
-- existing grants is a follow-up, not this migration.
--
-- Idempotent. Safe to run twice. One transaction.
-- ============================================================

BEGIN;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon;

DO $migrate$
BEGIN
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon';
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE '456 could not alter default privileges for supabase_admin: %', SQLERRM;
END
$migrate$;

COMMIT;
