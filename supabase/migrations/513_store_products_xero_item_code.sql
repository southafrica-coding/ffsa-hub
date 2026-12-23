-- ============================================================
-- 513 — Each Store product has its own Xero item code
-- ============================================================
-- Jack, 10 Dec 2026: every Store product gets its own Xero item, not one
-- shared STORE code. The invoice step (src/lib/store/xero-invoice.ts) reads
-- store_products.xero_item_code and puts it on that product's invoice line.
-- A product with no code is never invoiced (invoice_error names it); there is
-- no fallback to a shared code.
--
-- Proposed by Hub Backend (#867); reviewed and finalised by Hub Data.
-- Differs from the proposal only by the CHECK below (and BEGIN/COMMIT with a
-- lock_timeout).
--
-- Additive and safe to re-run. Nothing reads it until
-- STORE_XERO_INVOICES_ENABLED=1. No codes are seeded here: the codes
-- (planned STORE-CAP-BROWN, STORE-CAP-CREAM, STORE-YER-2026) are set by staff
-- once they exist in Xero.
--
-- Access: no policy or grant changes. store_products already has RLS; its
-- existing policies and the table-level grants cover the new column, so staff
-- (store_can_manage) can write it, and anon/authenticated can read it on
-- published products like every other column. The code is not a secret.
--
-- Locks: ADD COLUMN of a nullable column with no default is a catalogue-only
-- change (no table rewrite). The CHECK is validated against a handful of rows,
-- all NULL. Both take a brief ACCESS EXCLUSIVE lock; lock_timeout fails fast
-- instead of queueing behind a long query (just re-run).
--
-- Rollback: supabase/rollbacks/513_store_products_xero_item_code.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.store_products
  ADD COLUMN IF NOT EXISTS xero_item_code text;

COMMENT ON COLUMN public.store_products.xero_item_code IS
  'Xero (SA org) item code for this product''s invoice lines. Null = not set up in Xero yet: the Hub will not raise an invoice for an order containing it.';

-- Null (not set up) or a real code: not blank, no leading/trailing whitespace (a
-- padded code would not match the Xero item), and at most 30 characters
-- (Xero's item Code limit). Drop-then-add so a re-run, or a
-- column that already exists without it, still ends with the constraint.
ALTER TABLE public.store_products
  DROP CONSTRAINT IF EXISTS store_products_xero_item_code_check;
ALTER TABLE public.store_products
  ADD CONSTRAINT store_products_xero_item_code_check
  CHECK (xero_item_code IS NULL
         OR (char_length(xero_item_code) BETWEEN 1 AND 30
             AND xero_item_code !~ '(^\s|\s$)'));

COMMIT;
