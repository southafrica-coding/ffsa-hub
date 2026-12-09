-- Read-only: list SECURITY DEFINER functions in public that anon can EXECUTE.
-- Safe to run against prod (SELECT only). Used to snapshot before/after 452.
-- Columns: name, identity_args, return_type.

SELECT
  p.proname AS name,
  pg_get_function_identity_arguments(p.oid) AS identity_args,
  pg_catalog.format_type(p.prorettype, NULL) AS return_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prosecdef = true
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
ORDER BY 1, 2;
