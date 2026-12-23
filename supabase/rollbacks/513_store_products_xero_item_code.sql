-- ============================================================
-- FFSA Hub — Rollback 513: per-product Xero item code
--
-- Drops the CHECK and the store_products.xero_item_code column.
-- WARNING: this deletes any item codes staff have set. Export them first if
-- 513 has been live:
--   select slug, xero_item_code from public.store_products where xero_item_code is not null;
-- With the column gone the invoice step raises no invoice and records an
-- invoice_error naming migration 513 (it never falls back to a shared code),
-- so turn STORE_XERO_INVOICES_ENABLED off first or accept that.
-- Idempotent. Run on prod only with Jack's explicit OK.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.store_products
  DROP CONSTRAINT IF EXISTS store_products_xero_item_code_check;
ALTER TABLE public.store_products
  DROP COLUMN IF EXISTS xero_item_code;

COMMIT;
