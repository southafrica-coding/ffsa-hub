-- Read-only: which functions in public anon can EXECUTE, and the
-- context 459 relies on. Plain SELECTs, safe to run against prod.
-- Used to snapshot before/after 459. Run each section on its own.
--
-- Expected after 459, section 1 = exactly these 7 (all SECURITY
-- DEFINER):
--   equipment_free_by_day(uuid, date, date)
--   equipment_free_count(uuid, date, date, uuid)
--   equipment_free_from(uuid, date, integer, integer)
--   equipment_listed_availability(date, date)
--   has_equipment_access()
--   missio_calendar_feed(text)
--   store_can_view()

-- 1. Functions in public anon can execute (not extension members).
--    via: direct = anon has its own entry, public = PUBLIC entry
--    (or NULL proacl = built-in default), role = through another role.
SELECT
  p.oid::regprocedure::text AS function,
  CASE WHEN p.prosecdef THEN 'definer' ELSE 'invoker' END AS security,
  pg_get_userbyid(p.proowner) AS owner,  -- 459 can only revoke on functions postgres owns
  CASE p.prokind WHEN 'f' THEN 'function' WHEN 'p' THEN 'procedure'
                 WHEN 'a' THEN 'aggregate' WHEN 'w' THEN 'window' END AS kind,
  pg_catalog.format_type(p.prorettype, NULL) AS returns,
  CASE
    WHEN p.proacl IS NULL THEN 'public(default acl)'
    WHEN EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 'anon'::regrole::oid) THEN 'direct'
    WHEN EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) THEN 'public'
    ELSE 'role'
  END AS via,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
  )
ORDER BY 1;

-- 1b. Same, counts only (before 459 / after 459 = 7).
SELECT count(*) AS anon_executable,
       count(*) FILTER (WHERE p.prosecdef) AS definer,
       count(*) FILTER (WHERE NOT p.prosecdef) AS invoker
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
  );

-- 2. Extension-member functions in public anon can execute (459
--    leaves these alone).
SELECT e.extname, count(*) AS functions
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_depend d ON d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
JOIN pg_extension e ON e.oid = d.refobjid
WHERE n.nspname = 'public'
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
GROUP BY e.extname
ORDER BY 1;

-- 3. Public functions called by policies that apply to PUBLIC or
--    anon, on relations anon still has a privilege for (any
--    schema, storage.objects included). After 459 every row must
--    show anon_exec = true.
SELECT DISTINCT
  pol.polrelid::regclass::text AS relation,
  pol.polname AS policy,
  pol.polcmd AS cmd,
  pr.oid::regprocedure::text AS function,
  has_function_privilege('anon', pr.oid, 'EXECUTE') AS anon_exec
FROM pg_policy pol
JOIN pg_depend d ON d.classid = 'pg_policy'::regclass AND d.objid = pol.oid
                AND d.refclassid = 'pg_proc'::regclass
JOIN pg_proc pr ON pr.oid = d.refobjid
JOIN pg_namespace pn ON pn.oid = pr.pronamespace AND pn.nspname = 'public'
WHERE (0::oid = ANY (pol.polroles) OR 'anon'::regrole::oid = ANY (pol.polroles))
  AND has_any_column_privilege('anon', pol.polrelid, 'SELECT, INSERT, UPDATE')
ORDER BY 1, 2, 4;

-- 4. storage.objects / storage.buckets policies that apply to
--    PUBLIC or anon (expected: none).
SELECT schemaname, tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'storage'
  AND (roles @> ARRAY['public']::name[] OR roles @> ARRAY['anon']::name[])
ORDER BY 2, 3;

-- 5. Default privileges for functions (who new functions are
--    granted to). After 452: postgres -> postgres, service_role.
SELECT pg_get_userbyid(d.defaclrole) AS for_role,
       coalesce(n.nspname, '(all schemas)') AS schema,
       d.defaclacl
FROM pg_default_acl d
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE d.defaclobjtype = 'f'
ORDER BY 1, 2;

-- 6. Prior ACL snapshot for the functions 459 would touch (keep
--    the output with the apply notes; the rollback restores from
--    ops_private.acl_backup_459, this is the paper copy).
SELECT p.oid::regprocedure::text AS function,
       pg_get_userbyid(p.proowner) AS owner,
       coalesce(p.proacl::text, '(null: default)') AS proacl
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
  AND p.oid NOT IN (
    SELECT to_regprocedure(k)::oid FROM unnest(ARRAY[
      'public.equipment_free_by_day(uuid,date,date)',
      'public.equipment_free_count(uuid,date,date,uuid)',
      'public.equipment_free_from(uuid,date,integer,integer)',
      'public.equipment_listed_availability(date,date)',
      'public.has_equipment_access()',
      'public.missio_calendar_feed(text)',
      'public.store_can_view()'
    ]) k
    WHERE to_regprocedure(k) IS NOT NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
  )
ORDER BY 1;

-- 7. After 459 only: what 459 saved and which roles it re-granted.
--    (Errors with "relation does not exist" before 459.)
-- SELECT fn, owner_name, acl_was_null, regranted_to, saved_at
-- FROM ops_private.acl_backup_459 ORDER BY fn;
