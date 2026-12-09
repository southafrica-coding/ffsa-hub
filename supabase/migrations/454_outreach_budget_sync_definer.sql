-- ============================================================
-- FFSA Hub — Migration 454: make the outreach budget-line
-- sync trigger SECURITY DEFINER
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 451 and 452. It does not replace any
-- function body.
--
-- Numbered 454, off origin/main (2206a862, #782). 451 and 452
-- are already on main and were applied to prod at 14:42 SAST
-- on 30 Nov 2026. 453 (find_library_matches_for_user) is not
-- on main and is not applied. 438–443 are reserved for
-- Operations; 445–450 are reserved for Gideon's Legal 370–375
-- renumber. No 454_* file on origin/main or in open PRs
-- (remotes/pr/454 is an old outreach-finance PR, not a
-- migration). Checked 30 Nov 2026.
--
-- Why: 452 revoked PUBLIC/anon EXECUTE from
-- public.sync_outreach_team_budget, leaving
-- {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}.
-- The AFTER trigger trg_obl_sync calls that function from
-- public.outreach_budget_lines_changed(), which is SECURITY
-- INVOKER. When auth.users is deleted, outreach_budget_lines
-- .created_by is SET NULL and PostgreSQL 17 runs the trigger
-- as supabase_auth_admin, which has no EXECUTE on sync. That
-- login delete then fails. Prod already has this bug for 4
-- users (74 budget lines) since 452.
--
-- This migration:
--   * ALTER FUNCTION public.outreach_budget_lines_changed()
--     SECURITY DEFINER, so the trigger runs as its owner,
--     postgres, who can always execute sync.
--   * SET search_path = '' on that trigger function. Its
--     body only uses the plpgsql builtins TG_OP, OLD and
--     NEW, and the already-qualified
--     public.sync_outreach_team_budget(...). Safe.
--   * Leaves the prod body of sync_outreach_team_budget
--     unchanged (no new auth check).
--   * REVOKE ALL on sync FROM PUBLIC, anon, authenticated;
--     GRANT EXECUTE TO service_role only. Session budget-line
--     writes go through the DEFINER trigger, not a direct
--     call. A team member can no longer rpc sync. Cron /
--     service_role can still call it.
--   * REVOKE ALL on the trigger function FROM PUBLIC, anon,
--     authenticated; GRANT EXECUTE TO service_role only.
--     Postgres checks EXECUTE on a trigger function only at
--     CREATE TRIGGER time, not when the trigger fires (same
--     as the 35 trigger functions 452 made service_role
--     only). Leaving PUBLIC in the ACL would make this an
--     anon-executable SECURITY DEFINER and move
--     list_anon_secdef_exec from 42 to 43.
--
-- Idempotent. Missing functions are skipped with NOTICE
-- (to_regprocedure). Safe to run twice. One transaction.
-- ============================================================

BEGIN;

DO $migrate$
BEGIN
  IF to_regprocedure('public.outreach_budget_lines_changed()') IS NULL THEN
    RAISE NOTICE '454 skipped missing function public.outreach_budget_lines_changed()';
  ELSE
    -- Body only calls public.sync_outreach_team_budget and
    -- trigger builtins (TG_OP, OLD, NEW). search_path = '' is safe.
    EXECUTE 'ALTER FUNCTION public.outreach_budget_lines_changed() SECURITY DEFINER';
    EXECUTE $q$ALTER FUNCTION public.outreach_budget_lines_changed() SET search_path = ''$q$;
    -- EXECUTE is checked at CREATE TRIGGER, not at fire time, so
    -- existing writers still fire trg_obl_sync. Owner postgres
    -- keeps EXECUTE. Session roles and PUBLIC do not, so this
    -- does not become a new anon-executable SECURITY DEFINER.
    EXECUTE 'REVOKE ALL ON FUNCTION public.outreach_budget_lines_changed() FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.outreach_budget_lines_changed() TO service_role';
  END IF;

  IF to_regprocedure('public.sync_outreach_team_budget(uuid)') IS NULL THEN
    RAISE NOTICE '454 skipped missing function public.sync_outreach_team_budget(uuid)';
  ELSE
    -- Owner postgres keeps EXECUTE. Session roles and PUBLIC do not.
    EXECUTE 'REVOKE ALL ON FUNCTION public.sync_outreach_team_budget(uuid) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.sync_outreach_team_budget(uuid) TO service_role';
  END IF;
END
$migrate$;

COMMIT;
