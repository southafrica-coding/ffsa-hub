-- Undo migration 459 (anon EXECUTE on public functions;
-- visas.* in has_program_view_access).
--
-- 1. has_program_view_access(uuid): restores the 458 body
--    verbatim (eight schools.* keys, no visas.*). ACL is kept
--    (CREATE OR REPLACE does not change it).
-- 2. Every function 459 touched: rebuilds its ACL from
--    ops_private.acl_backup_459, which 459 filled with each
--    function's exact proacl just before revoking. For each
--    function whose ACL differs: every entry is revoked, the
--    owner's included (this drops the direct grants 459 added
--    to keep EXECUTE for authenticated, service_role, ...),
--    then the saved entries are granted again in their saved
--    order,
--    WITH GRANT OPTION where they had it (same approach as the
--    457 rollback). Then the set of ACL entries (grantee,
--    grantor, privilege, grant option) is asserted equal to the
--    saved one; the whole rollback aborts otherwise. The result
--    is byte-identical, except that a function whose proacl was
--    NULL (built-in default) comes back as the explicit
--    equivalent {=X/owner,owner=X/owner}.
-- 3. Empties ops_private.acl_backup_459 at the end (a later
--    re-apply of 459 then saves fresh prior ACLs). The table and
--    schema stay; drop them by hand once 459 is settled:
--    DROP TABLE ops_private.acl_backup_459; DROP SCHEMA ops_private;
--
-- Functions created after 459 are not touched. Functions 459
-- saved that no longer exist are skipped with NOTICE.
--
-- Run on prod only with Jack's explicit OK.
-- Idempotent. Safe to run twice. One transaction.

BEGIN;

CREATE OR REPLACE FUNCTION public.has_program_view_access(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_hub_user()
     AND (
          public.is_admin()
       OR public.has_schools_access(target_program_id)
       OR public.is_program_staff(target_program_id)
       OR EXISTS (
            SELECT 1
            FROM public.user_permissions up
            JOIN public.permissions p ON p.id = up.permission_id
            WHERE up.user_id = (SELECT auth.uid())
              AND p.key = ANY (ARRAY[
                'schools.view',
                'schools.manage',
                'schools.view_applications',
                'schools.approve_applications',
                'schools.manage_enrollments',
                'schools.manage_attendance',
                'schools.assignable_as_contact',
                'schools.templates.manage'
              ])
              AND (
                up.scope_type IS NULL
                OR (up.scope_type = 'program' AND up.scope_id = target_program_id)
              )
          )
       OR EXISTS (
            SELECT 1
            FROM public.user_roles ur
            JOIN public.role_permissions rp ON rp.role_id = ur.role_id
            JOIN public.permissions p ON p.id = rp.permission_id
            WHERE ur.user_id = (SELECT auth.uid())
              AND p.key = ANY (ARRAY[
                'schools.view',
                'schools.manage',
                'schools.view_applications',
                'schools.approve_applications',
                'schools.manage_enrollments',
                'schools.manage_attendance',
                'schools.assignable_as_contact',
                'schools.templates.manage'
              ])
              AND (
                ur.scope_type IS NULL
                OR (ur.scope_type = 'program' AND ur.scope_id = target_program_id)
              )
          )
     );
$$;


DO $rollback$
DECLARE
  b record;
  fn regprocedure;
  a record;
  cur aclitem[];
  owner_oid oid;
  grantee_sql text;
  n_restored int := 0;
BEGIN
  -- Backup keys are schema-qualified; resolve them with an empty
  -- search_path. Local to this transaction.
  PERFORM set_config('search_path', '', true);

  IF to_regclass('ops_private.acl_backup_459') IS NULL THEN
    RAISE NOTICE '459 rollback: no ops_private.acl_backup_459 (459 never applied); ACLs left as they are';
    RETURN;
  END IF;

  FOR b IN SELECT * FROM ops_private.acl_backup_459 ORDER BY fn LOOP
    fn := to_regprocedure(b.fn);
    IF fn IS NULL THEN
      RAISE NOTICE '459 rollback skipped missing function %', b.fn;
      CONTINUE;
    END IF;
    SELECT proowner, coalesce(proacl, acldefault('f', proowner)) INTO owner_oid, cur
    FROM pg_proc WHERE oid = fn;

    IF (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(cur) x)
       IS NOT DISTINCT FROM
       (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(b.acl_before) x) THEN
      CONTINUE;
    END IF;

    -- Clear every entry (the owner's too, so PUBLIC can go back in
    -- front of it), then grant the recorded ones back in their
    -- recorded order (GRANT appends), so the ACL comes back
    -- byte-identical. Within this transaction only; nobody sees the gap.
    FOR a IN
      SELECT DISTINCT e.grantee FROM aclexplode(cur) e
    LOOP
      grantee_sql := CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END;
      EXECUTE format('REVOKE ALL ON ROUTINE %s FROM %s', fn, grantee_sql);
    END LOOP;

    -- Entries that were there before, in their recorded order.
    FOR a IN
      SELECT o.grantee, o.is_grantable, u.ord
      FROM unnest(b.acl_before) WITH ORDINALITY AS u(item, ord)
      CROSS JOIN LATERAL aclexplode(ARRAY[u.item]) o
      ORDER BY u.ord
    LOOP
      grantee_sql := CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END;
      EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO %s%s', fn, grantee_sql,
                     CASE WHEN a.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
    END LOOP;

    SELECT coalesce(proacl, acldefault('f', proowner)) INTO cur FROM pg_proc WHERE oid = fn;
    IF (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(cur) x)
       IS DISTINCT FROM
       (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(b.acl_before) x) THEN
      RAISE EXCEPTION '459 rollback: % ACL is % (expected the entries of %)', b.fn, cur, b.acl_before;
    END IF;
    n_restored := n_restored + 1;
  END LOOP;

  -- Empty the backup, so a later re-apply of 459 saves fresh prior ACLs
  -- instead of reusing these.
  DELETE FROM ops_private.acl_backup_459;

  RAISE NOTICE '459 rollback restored the ACL of % functions', n_restored;
END
$rollback$;

COMMIT;
