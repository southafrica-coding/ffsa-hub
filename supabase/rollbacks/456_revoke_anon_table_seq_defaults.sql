-- Undo migration 456 (default privileges on tables and
-- sequences in public). Restores the production default ACLs
-- as recorded on 30 Nov 2026 (Africa/Johannesburg) after 451
-- and 452, from pg_default_acl:
--
--   tables,    FOR ROLE postgres:
--     {postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
--   sequences, FOR ROLE postgres:
--     {postgres=rwU/postgres,anon=rwU/postgres,authenticated=rwU/postgres,service_role=rwU/postgres}
--
-- No PUBLIC entry is added (the prior prod ACL has none).
-- authenticated and service_role are revoked and re-granted
-- so the aclitem order matches prod. supabase_admin is
-- attempted in an exception block.
--
-- Does not change grants on existing objects.
-- Run on prod only with Jack's explicit OK.
-- Idempotent. Safe to run twice.

BEGIN;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;

DO $rollback$
BEGIN
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role';
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE '456 rollback could not alter default privileges for supabase_admin: %', SQLERRM;
END
$rollback$;

COMMIT;
