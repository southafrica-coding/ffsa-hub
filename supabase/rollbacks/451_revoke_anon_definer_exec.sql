-- Undo migration 451 (function EXECUTE grants).
-- Restores the production ACLs as recorded on 30 Nov 2026
-- (Africa/Johannesburg) from pg_proc.proacl, before 451:
--
--   public.org_match_user(text)
--     {postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
--   public.missio_calendar_feed(text)
--     {postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
--
-- That is: REVOKE FROM PUBLIC, then GRANT EXECUTE to anon,
-- authenticated and service_role (the owner, postgres, keeps
-- EXECUTE). Run on prod only with Jack's explicit OK.
-- Idempotent. Missing functions are skipped. Safe to run twice.

BEGIN;

DO $rollback$
BEGIN
  IF to_regprocedure('public.org_match_user(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.org_match_user(text) FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.org_match_user(text) TO anon, authenticated, service_role';
  END IF;

  IF to_regprocedure('public.missio_calendar_feed(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.missio_calendar_feed(text) FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.missio_calendar_feed(text) TO anon, authenticated, service_role';
  END IF;
END
$rollback$;

COMMIT;
