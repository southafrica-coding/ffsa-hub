-- Undo migration 453 (find_library_matches_for_user EXECUTE).
-- Restores the production ACL as recorded on 30 Nov 2026
-- (Africa/Johannesburg), after 451 and 452 were applied at
-- 14:42 SAST, from pg_proc.proacl:
--
--   public.find_library_matches_for_user(uuid)
--     {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
--
-- That is: no PUBLIC, no anon; GRANT EXECUTE to service_role,
-- then authenticated, so the restored proacl is byte-identical
-- to prod (the owner, postgres, keeps EXECUTE).
-- Run on prod only with Jack's explicit OK.
-- Idempotent. Missing function is skipped with NOTICE. Safe
-- to run twice.

BEGIN;

DO $rollback$
BEGIN
  IF to_regprocedure('public.find_library_matches_for_user(uuid)') IS NULL THEN
    RAISE NOTICE '453 rollback skipped missing function public.find_library_matches_for_user(uuid)';
  ELSE
    EXECUTE 'REVOKE ALL ON FUNCTION public.find_library_matches_for_user(uuid) FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.find_library_matches_for_user(uuid) TO service_role, authenticated';
  END IF;
END
$rollback$;

COMMIT;
