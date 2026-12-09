-- ============================================================
-- FFSA Hub — Migration 453: find_library_matches_for_user is
-- service_role only
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 451 and 452. It only changes privileges;
-- it does not replace the function body.
--
-- Numbered 453, stacked on 31b39728 (451+452). 444 is the latest
-- on main; 438–443 are reserved for Operations; 445–450 are
-- reserved for Gideon's Legal 370–375 renumber; 451–452 are on
-- fix/revoke-anon-definer-exec (applied to prod at 14:42 SAST
-- on 30 Nov 2026). No 453 file on origin/main, open PRs, or
-- box worktrees. remotes/pr/453 is an old events PR, not a
-- migration file.
--
-- public.find_library_matches_for_user(p_user_id uuid) is a
-- SECURITY DEFINER function that returns candidate library
-- person matches, including email, name and date of birth.
-- After 452, anon can no longer execute it, but authenticated
-- still can. The TypeScript wrapper findMatchesForUser() in
-- src/services/records-library.ts has no callers. The only
-- SQL caller is auto_link_library_records_for_user(), which
-- is also SECURITY DEFINER and runs as the owner. There are
-- no policy, view, trigger or invoker-function references
-- on prod. Revoking authenticated therefore does not break
-- a session path.
--
-- Current prod proacl (after 451+452, 30 Nov 2026):
--   {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
--
-- Idempotent. Missing function is skipped with NOTICE
-- (to_regprocedure). Safe to run twice. One transaction.
-- ============================================================

BEGIN;

DO $migrate$
BEGIN
  -- Identity arguments on prod are (p_user_id uuid).
  -- to_regprocedure takes types only: (uuid).
  IF to_regprocedure('public.find_library_matches_for_user(uuid)') IS NULL THEN
    RAISE NOTICE '453 skipped missing function public.find_library_matches_for_user(uuid)';
  ELSE
    EXECUTE 'REVOKE ALL ON FUNCTION public.find_library_matches_for_user(uuid) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.find_library_matches_for_user(uuid) TO service_role';
  END IF;
END
$migrate$;

COMMIT;

-- ============================================================
-- Validation (run after applying)
-- ------------------------------------------------------------
--   SELECT has_function_privilege('anon',          'public.find_library_matches_for_user(uuid)', 'EXECUTE'); -- false
--   SELECT has_function_privilege('authenticated', 'public.find_library_matches_for_user(uuid)', 'EXECUTE'); -- false
--   SELECT has_function_privilege('service_role',  'public.find_library_matches_for_user(uuid)', 'EXECUTE'); -- true
--   -- supabase/scripts/ops/list_anon_secdef_exec.sql stays at 42
-- ============================================================
