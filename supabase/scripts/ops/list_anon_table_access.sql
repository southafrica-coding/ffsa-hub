-- Read-only: list tables, views and sequences in public that anon
-- (or PUBLIC) can reach through grants. RLS still applies on top;
-- this is the grant layer only. Safe to run against prod (SELECT
-- only). Used to snapshot before/after 457.
-- Columns: kind, name, table_privs (table-level), column_privs
-- (column-level only, when there is no table-level grant), rls,
-- security_invoker (views).
-- Expected after 457: store_products, store_variants,
-- equipment_categories, equipment_settings,
-- equipment_product_photos, equipment_kit_parts,
-- equipment_related (SELECT), and equipment_products (column
-- SELECT). Nothing else.

SELECT
  CASE c.relkind
    WHEN 'r' THEN 'table' WHEN 'p' THEN 'table' WHEN 'v' THEN 'view'
    WHEN 'm' THEN 'matview' WHEN 'f' THEN 'foreign' WHEN 'S' THEN 'sequence'
  END AS kind,
  c.relname AS name,
  CASE WHEN c.relkind = 'S' THEN
    concat_ws(',',
      CASE WHEN has_sequence_privilege('anon', c.oid, 'USAGE') THEN 'USAGE' END,
      CASE WHEN has_sequence_privilege('anon', c.oid, 'SELECT') THEN 'SELECT' END,
      CASE WHEN has_sequence_privilege('anon', c.oid, 'UPDATE') THEN 'UPDATE' END)
  ELSE
    concat_ws(',',
      CASE WHEN has_table_privilege('anon', c.oid, 'SELECT') THEN 'SELECT' END,
      CASE WHEN has_table_privilege('anon', c.oid, 'INSERT') THEN 'INSERT' END,
      CASE WHEN has_table_privilege('anon', c.oid, 'UPDATE') THEN 'UPDATE' END,
      CASE WHEN has_table_privilege('anon', c.oid, 'DELETE') THEN 'DELETE' END,
      CASE WHEN has_table_privilege('anon', c.oid, 'TRUNCATE') THEN 'TRUNCATE' END,
      CASE WHEN has_table_privilege('anon', c.oid, 'REFERENCES') THEN 'REFERENCES' END,
      CASE WHEN has_table_privilege('anon', c.oid, 'TRIGGER') THEN 'TRIGGER' END,
      CASE WHEN has_table_privilege('anon', c.oid, 'MAINTAIN') THEN 'MAINTAIN' END)
  END AS table_privs,
  CASE WHEN c.relkind <> 'S' AND NOT has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES') THEN
    concat_ws(',',
      CASE WHEN has_any_column_privilege('anon', c.oid, 'SELECT') THEN 'SELECT' END,
      CASE WHEN has_any_column_privilege('anon', c.oid, 'INSERT') THEN 'INSERT' END,
      CASE WHEN has_any_column_privilege('anon', c.oid, 'UPDATE') THEN 'UPDATE' END,
      CASE WHEN has_any_column_privilege('anon', c.oid, 'REFERENCES') THEN 'REFERENCES' END)
  END AS column_privs,
  c.relrowsecurity AS rls,
  coalesce('security_invoker=true' = ANY (c.reloptions)
           OR 'security_invoker=on' = ANY (c.reloptions), false) AS security_invoker
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  AND (
    CASE WHEN c.relkind = 'S' THEN
      has_sequence_privilege('anon', c.oid, 'USAGE, SELECT, UPDATE')
    ELSE
      has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      OR has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
    END
  )
ORDER BY 1, 2;
