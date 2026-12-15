-- ============================================================
-- FFSA Hub — Rollback 514: Store paperback interest list
--
-- Drops public.store_paperback_interests (its policy, constraints, index and
-- grants go with it).
-- WARNING: this deletes every name and email on the list. Export first if 514
-- has been live (the staff page at /store/admin/paperback-interest has a CSV
-- download), or:
--   select p.slug, i.name, i.email, i.source, i.created_at
--     from public.store_paperback_interests i
--     join public.store_products p on p.id = i.product_id
--    order by i.created_at;
-- With the table gone the form and the staff page answer "not available yet"
-- (nothing breaks), so the app does not need to be rolled back first.
-- Idempotent. Run on prod only with Jack's explicit OK.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS public.store_paperback_interests;

COMMIT;
