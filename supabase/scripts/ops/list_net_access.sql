-- Read-only: who can use pg_net's `net` schema, and what in our database relies on it.
-- Safe to run against prod (plain SELECTs; reads catalogs only, never queue/response
-- contents, which can hold request headers such as the campaign-drip bearer token).
--
-- Why this is an ops check and not a migration (see the 461 notes in the PR): Supabase
-- creates pg_net as supabase_admin, so supabase_admin owns `net` and made every grant on
-- it. postgres is not its owner, not a member of it and holds no grant option, so
-- REVOKE run as postgres only prints "no privileges could be revoked" and changes
-- nothing. Closing anon/authenticated access needs Supabase (support, or pg_net 1.0 +
-- supabase/postgres#2628). Until then the guard is: `net` must stay out of the Data API's
-- exposed schemas, and nothing anon/authenticated can call may reach net.* for them.
--
-- Output: key|value rows. Expect anon_can_use_net|t until Supabase changes the grants;
-- the rows that must stay empty/0 are the *_referencing_net and net_user_triggers ones.

SELECT 'net_owner' AS key, nspowner::regrole::text AS value FROM pg_namespace WHERE nspname = 'net'
UNION ALL
SELECT 'pg_net_version', extversion FROM pg_extension WHERE extname = 'pg_net'
UNION ALL
SELECT 'postgres_can_revoke_on_net',
       (pg_has_role('postgres', n.nspowner, 'MEMBER')
        OR has_schema_privilege('postgres', 'net', 'USAGE WITH GRANT OPTION'))::text
FROM pg_namespace n WHERE n.nspname = 'net'
UNION ALL
SELECT 'net_schema_acl', nspacl::text FROM pg_namespace WHERE nspname = 'net'
UNION ALL
SELECT 'net_rel_acl:' || c.relname, coalesce(c.relacl::text, 'NULL') || ' rls=' || c.relrowsecurity
FROM pg_class c WHERE c.relnamespace = 'net'::regnamespace AND c.relkind IN ('r', 'S', 'v')
UNION ALL
SELECT 'net_fn_acl:' || p.oid::regprocedure::text,
       coalesce(p.proacl::text, 'NULL(PUBLIC)') || CASE WHEN p.prosecdef THEN ' definer' ELSE ' invoker' END
FROM pg_proc p WHERE p.pronamespace = 'net'::regnamespace
UNION ALL
SELECT r || '_can_use_net',
       (has_schema_privilege(r, 'net', 'USAGE')
        AND (EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'net'::regnamespace
                       AND p.proname IN ('http_get', 'http_post', 'http_delete')
                       AND has_function_privilege(r, p.oid, 'EXECUTE'))
             OR has_table_privilege(r, 'net.http_request_queue', 'INSERT')
             OR has_table_privilege(r, 'net.http_request_queue', 'SELECT')
             OR has_table_privilege(r, 'net._http_response', 'SELECT')))::text
FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'postgres', 'supabase_functions_admin']) AS r
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r)
UNION ALL
SELECT 'pg_net_worker_role', coalesce(nullif(current_setting('pg_net.username', true), ''), '(unset: bootstrap superuser)')
UNION ALL
SELECT 'functions_referencing_net',
       coalesce(string_agg(p.oid::regprocedure::text || ' anon=' || has_function_privilege('anon', p.oid, 'EXECUTE')
                           || ' authenticated=' || has_function_privilege('authenticated', p.oid, 'EXECUTE'), ', '), '')
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname NOT IN ('net', 'pg_catalog', 'information_schema', 'extensions')
  AND p.prosrc ~* '\mnet\s*\.'
UNION ALL
SELECT 'views_referencing_net', coalesce(string_agg(DISTINCT v.oid::regclass::text, ', '), '')
FROM pg_rewrite rw
JOIN pg_class v ON v.oid = rw.ev_class
JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = rw.oid AND d.refclassid = 'pg_class'::regclass
JOIN pg_class t ON t.oid = d.refobjid
WHERE t.relnamespace = 'net'::regnamespace AND v.relnamespace <> 'net'::regnamespace
UNION ALL
SELECT 'net_user_triggers', count(*)::text
FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
WHERE c.relnamespace = 'net'::regnamespace AND NOT tg.tgisinternal
UNION ALL
SELECT 'cron_jobs_using_net',
       coalesce(string_agg(j.jobname || ' as ' || j.username || ' (' || j.schedule || ')', ', ' ORDER BY j.jobname), '')
FROM cron.job j WHERE j.command ~* '\mnet\s*\.'
UNION ALL
SELECT 'queue_rows', count(*)::text FROM net.http_request_queue
UNION ALL
SELECT 'response_rows', count(*)::text FROM net._http_response
ORDER BY 1;
