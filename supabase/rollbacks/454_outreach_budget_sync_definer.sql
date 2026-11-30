-- Undo migration 454 (outreach budget-line sync trigger).
-- Restores the production state recorded on 30 Nov 2026
-- (Africa/Johannesburg) after 451 and 452:
--
--   public.outreach_budget_lines_changed()
--     SECURITY INVOKER, SET search_path TO 'public'
--     (proconfig = {search_path=public})
--     proacl {=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
--     recorded read-only from prod on 30 Nov 2026
--
--   public.sync_outreach_team_budget(uuid)
--     body unchanged
--     proacl {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
--
-- Run on prod only with Jack's explicit OK.
-- Idempotent. Missing functions are skipped with NOTICE. Safe
-- to run twice.

BEGIN;

DO $rollback$
BEGIN
  IF to_regprocedure('public.outreach_budget_lines_changed()') IS NULL THEN
    RAISE NOTICE '454 rollback skipped missing function public.outreach_budget_lines_changed()';
  ELSE
    EXECUTE 'ALTER FUNCTION public.outreach_budget_lines_changed() SECURITY INVOKER';
    EXECUTE $q$ALTER FUNCTION public.outreach_budget_lines_changed() SET search_path TO 'public'$q$;
    -- Include postgres in the REVOKE/GRANT so PUBLIC is first,
    -- matching the recorded prod proacl (granting onto an existing
    -- owner entry would leave postgres first).
        EXECUTE 'REVOKE ALL ON FUNCTION public.outreach_budget_lines_changed() FROM PUBLIC, postgres, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.outreach_budget_lines_changed() TO PUBLIC, postgres, anon, authenticated, service_role';
  END IF;

  IF to_regprocedure('public.sync_outreach_team_budget(uuid)') IS NULL THEN
    RAISE NOTICE '454 rollback skipped missing function public.sync_outreach_team_budget(uuid)';
  ELSE
    EXECUTE 'REVOKE ALL ON FUNCTION public.sync_outreach_team_budget(uuid) FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.sync_outreach_team_budget(uuid) TO service_role, authenticated';
  END IF;
END
$rollback$;

COMMIT;
