-- ============================================================
-- FFSA Hub — Migration 459: Revoke anon EXECUTE on public
-- functions anon has no use for; visas.* in
-- has_program_view_access
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 458 (applied to prod 30 Nov 2026,
-- #788 merged as 91bbb15d). Rollback:
-- supabase/rollbacks/459_revoke_anon_helper_execute.sql.
--
-- Numbered 459: latest on main (91bbb15d) is 458.
--
-- Why
--   452 locked down SECURITY DEFINER functions but kept anon
--   on 42 of them, mostly the older RLS predicates (is_admin,
--   has_role, has_permission, has_any_role, can_*/is_*...),
--   because policies open to PUBLIC/anon on tables anon could
--   then reach called them. 457 removed anon's table grants
--   except the 8 storefront objects, so those policies are no
--   longer evaluated for anon. SECURITY INVOKER functions were
--   never in 452's scope and most still carry PUBLIC and/or a
--   direct anon grant from Supabase's old default privileges.
--   Every one of them is callable as anon over
--   /rest/v1/rpc/<name>.
--
-- Who still runs a public function as anon (code read on
-- 91bbb15d; every other public page and public API uses the
-- service-role client, see the 457 header):
--   missio_calendar_feed(text)        public .ics feed + web view
--     (publicFeedClient, anon key, no session) — kept since 395/451
--   has_equipment_access()            /hire/p/[slug] rpc as anon
--     (staff check), and the RLS on equipment_categories,
--     equipment_products, equipment_product_photos (policies TO
--     PUBLIC: is_visible/is_listed OR has_equipment_access())
--   store_can_view()                  RLS on store_products and
--     store_variants (policies TO anon, authenticated)
--   equipment_listed_availability(date, date)
--   equipment_free_count(uuid, date, date, uuid)
--   equipment_free_by_day(uuid, date, date)
--   equipment_free_from(uuid, date, integer, integer)
--                                     /hire, /hire/c, /hire/p,
--     /hire/request and /api/public/hire-request (loadStore,
--     freeCountForKit, freeByDay, freeFrom) with the anon key
-- /t/[tag] only calls has_equipment_access when signed in. The
-- Store routes only read tables as anon. No storage.objects
-- policy applies to anon or PUBLIC (prod scan for 457; the repo
-- storage policies are all TO authenticated). Those 7 are the
-- keep-list; all 7 are SECURITY DEFINER, so functions they call
-- run as the owner and need no anon grant.
--
-- What this does
--   1. has_program_view_access(uuid): adds visas.manage and
--      visas.follow_up to the two key lists, so the helper
--      agrees with the Training gate (lib/auth/
--      schools-program-access.ts counts every module='schools'
--      key, and both visas keys are module 'schools', 361).
--      Otherwise the 458 body verbatim: SECURITY DEFINER,
--      search_path '', is_active_hub_user() first, (SELECT
--      auth.uid()). ACL unchanged (authenticated, service_role).
--   2. Catalog-driven, at apply time: every function in public
--      that anon can EXECUTE (directly, via PUBLIC, or via a
--      role anon inherits), except the keep-list and functions
--      that belong to an extension (see below):
--        * its exact proacl is saved to
--          ops_private.acl_backup_459 (for the rollback);
--        * REVOKE ALL FROM PUBLIC, anon;
--        * every other role that could EXECUTE it before and
--          lost it with PUBLIC (authenticated, service_role,
--          supabase_auth_admin for trigger cascades from
--          auth.users, ...) gets a direct GRANT EXECUTE back.
--          Superusers, pg_* roles, anon and authenticator are
--          not considered (authenticator only switches role).
--      So the only role whose effective EXECUTE changes is anon.
--   3. Keep-list: GRANT EXECUTE TO anon (no-op on prod);
--      NOTICE if a keep-list function is missing or is not
--      SECURITY DEFINER.
--   4. Checks (RAISE rolls back everything):
--        a. anon can EXECUTE nothing in public outside the
--           keep-list (extension members excepted);
--        b. every function in public that a policy open to
--           PUBLIC or anon depends on (pg_depend), on a relation
--           anon still has any privilege on, in any schema
--           (storage.objects included), stays anon-executable —
--           otherwise that relation would start failing with
--           42501 for signed-out visitors;
--        c. no role other than anon lost EXECUTE on any
--           function this migration touched (checked per
--           function in the loop, and against the saved ACLs).
--
-- Extension members (pg_depend deptype 'e', e.g. btree_gist's
-- support functions if it sits in public) are left alone: they
-- are not helpers, they are reinstated by extension upgrades,
-- and opclass support calls don't check EXECUTE. The ops script
-- lists them separately.
--
-- Default privileges are not touched: 452 already removed
-- PUBLIC/anon/authenticated from postgres's function defaults
-- (supabase_admin's could not be changed then). Re-run
-- supabase/scripts/ops/list_anon_function_exec.sql after schema
-- work; it also shows pg_default_acl for functions.
--
-- Idempotent (a second run touches nothing and keeps the first
-- run's backup rows). One transaction.
-- ============================================================

BEGIN;

-- ────────────────────────────────────────────────────────────
-- 1. has_program_view_access: count visas.* like the app gate
-- ────────────────────────────────────────────────────────────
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
                'schools.templates.manage',
                'visas.manage',
                'visas.follow_up'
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
                'schools.templates.manage',
                'visas.manage',
                'visas.follow_up'
              ])
              AND (
                ur.scope_type IS NULL
                OR (ur.scope_type = 'program' AND ur.scope_id = target_program_id)
              )
          )
     );
$$;


REVOKE ALL ON FUNCTION public.has_program_view_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_program_view_access(uuid) TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 2. Backup table for the rollback (not exposed to the API:
--    no USAGE on the schema for PUBLIC/anon/authenticated)
-- ────────────────────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS ops_private;
REVOKE ALL ON SCHEMA ops_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS ops_private.acl_backup_459 (
  fn          text PRIMARY KEY,         -- regprocedure text, e.g. public.is_admin()
  owner_name  text NOT NULL,
  acl_before  aclitem[] NOT NULL,       -- exact proacl (acldefault when it was NULL)
  acl_was_null boolean NOT NULL,
  regranted_to text[] NOT NULL DEFAULT '{}',  -- roles given a direct grant to keep EXECUTE
  saved_at    timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE ops_private.acl_backup_459 FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE ops_private.acl_backup_459 ENABLE ROW LEVEL SECURITY;

-- ────────────────────────────────────────────────────────────
-- 3. Revoke anon (and PUBLIC) EXECUTE outside the keep-list
-- ────────────────────────────────────────────────────────────
DO $migrate$
DECLARE
  -- Functions signed-out visitors still need (see header).
  keep_anon text[] := ARRAY[
    'public.equipment_free_by_day(uuid,date,date)',
    'public.equipment_free_count(uuid,date,date,uuid)',
    'public.equipment_free_from(uuid,date,integer,integer)',
    'public.equipment_listed_availability(date,date)',
    'public.has_equipment_access()',
    'public.missio_calendar_feed(text)',
    'public.store_can_view()'
  ];
  keep_oids oid[] := '{}';
  k text;
  kfn regprocedure;
  r record;
  ro record;
  had oid[];
  regranted text[];
  leftover text;
  n_revoked int := 0;
BEGIN
  -- Schema-qualified names in regprocedure/regclass output (backup
  -- keys, messages). Local to this transaction.
  PERFORM set_config('search_path', '', true);

  FOREACH k IN ARRAY keep_anon LOOP
    kfn := to_regprocedure(k);
    IF kfn IS NULL THEN
      RAISE NOTICE '459 keep-list function % is missing', k;
    ELSE
      keep_oids := keep_oids || kfn::oid;
      IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = kfn) THEN
        RAISE NOTICE '459 keep-list function % is not SECURITY DEFINER; functions it calls need anon EXECUTE too', k;
      END IF;
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon', kfn);
    END IF;
  END LOOP;

  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS fn, p.proowner, p.proacl
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT (p.oid = ANY (keep_oids))
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
      )
    ORDER BY p.oid::regprocedure::text
  LOOP
    -- Roles (other than anon) that can execute it now.
    SELECT coalesce(array_agg(rl.oid), '{}') INTO had
    FROM pg_roles rl
    WHERE rl.rolname NOT IN ('anon', 'authenticator')
      AND rl.rolname !~ '^pg_'
      AND NOT rl.rolsuper
      AND rl.oid <> r.proowner
      AND has_function_privilege(rl.oid, r.oid, 'EXECUTE');

    INSERT INTO ops_private.acl_backup_459 (fn, owner_name, acl_before, acl_was_null)
    VALUES (r.fn::text, pg_get_userbyid(r.proowner),
            coalesce(r.proacl, acldefault('f', r.proowner)), r.proacl IS NULL)
    ON CONFLICT (fn) DO NOTHING;

    EXECUTE format('REVOKE ALL ON ROUTINE %s FROM PUBLIC, anon', r.fn);

    regranted := '{}';
    FOR ro IN
      SELECT rl.rolname FROM pg_roles rl
      WHERE rl.oid = ANY (had) AND NOT has_function_privilege(rl.oid, r.oid, 'EXECUTE')
      ORDER BY CASE rl.rolname WHEN 'authenticated' THEN 0 WHEN 'service_role' THEN 1 ELSE 2 END, rl.rolname
    LOOP
      EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO %I', r.fn, ro.rolname);
      regranted := regranted || ro.rolname::text;
    END LOOP;

    IF EXISTS (SELECT 1 FROM unnest(had) h WHERE NOT has_function_privilege(h, r.oid, 'EXECUTE')) THEN
      RAISE EXCEPTION '459: could not keep EXECUTE for every non-anon role on % (owner %)', r.fn, pg_get_userbyid(r.proowner);
    END IF;

    UPDATE ops_private.acl_backup_459
       SET regranted_to = (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(regranted_to || regranted) x)
     WHERE fn = r.fn::text AND regranted <> '{}';

    n_revoked := n_revoked + 1;
  END LOOP;

  RAISE NOTICE '459 revoked anon/PUBLIC EXECUTE on % functions', n_revoked;

  -- a. Nothing outside the keep-list stays executable by anon.
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text) INTO leftover
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT (p.oid = ANY (keep_oids))
    AND NOT EXISTS (
      SELECT 1 FROM pg_depend d
      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
    );
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION '459: anon can still execute: %', leftover;
  END IF;

  -- b. Policies anon is evaluated under must not call a public
  --    function anon cannot execute.
  SELECT string_agg(DISTINCT format('%s on %s -> %s', pol.polname, pol.polrelid::regclass, pr.oid::regprocedure), '; ')
    INTO leftover
  FROM pg_policy pol
  JOIN pg_depend d ON d.classid = 'pg_policy'::regclass AND d.objid = pol.oid
                  AND d.refclassid = 'pg_proc'::regclass
  JOIN pg_proc pr ON pr.oid = d.refobjid
  JOIN pg_namespace pn ON pn.oid = pr.pronamespace AND pn.nspname = 'public'
  WHERE (0::oid = ANY (pol.polroles) OR 'anon'::regrole::oid = ANY (pol.polroles))
    AND (
         (pol.polcmd IN ('*', 'r') AND has_any_column_privilege('anon', pol.polrelid, 'SELECT'))
      OR (pol.polcmd IN ('*', 'a') AND has_any_column_privilege('anon', pol.polrelid, 'INSERT'))
      OR (pol.polcmd IN ('*', 'w') AND has_any_column_privilege('anon', pol.polrelid, 'UPDATE'))
      OR (pol.polcmd IN ('*', 'd') AND has_table_privilege('anon', pol.polrelid, 'DELETE'))
    )
    AND NOT has_function_privilege('anon', pr.oid, 'EXECUTE');
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION '459: policies anon is evaluated under call functions anon cannot execute: %', leftover;
  END IF;

  -- c. No other role lost EXECUTE on what was touched here.
  SELECT string_agg(format('%s (%s)', b.fn, rl.rolname), ', ') INTO leftover
  FROM ops_private.acl_backup_459 b
  CROSS JOIN LATERAL aclexplode(b.acl_before) a
  JOIN pg_roles rl ON rl.oid = a.grantee
  WHERE to_regprocedure(b.fn) IS NOT NULL
    AND a.privilege_type = 'EXECUTE'
    AND rl.rolname NOT IN ('anon', 'authenticator')
    AND NOT has_function_privilege(rl.oid, to_regprocedure(b.fn), 'EXECUTE');
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION '459: these roles lost EXECUTE: %', leftover;
  END IF;
END
$migrate$;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   supabase/scripts/ops/list_anon_function_exec.sql
--     -> section 1 lists exactly the 7 keep-list functions.
--   SELECT count(*) FROM ops_private.acl_backup_459;  -- = NOTICE count
--   SELECT has_function_privilege('anon', 'public.is_admin()', 'EXECUTE');          -- false
--   SELECT has_function_privilege('authenticated', 'public.is_admin()', 'EXECUTE'); -- true
-- Smoke (signed out): /hire, /hire/p/<slug>, /hire/request,
-- /store, /store/p/<slug>, a Missio calendar feed link.
-- Smoke (signed in, non-admin): any page; Training program
-- page References tab.
-- ============================================================
