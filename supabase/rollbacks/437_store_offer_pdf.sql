-- Reverses 437_store_offer_pdf.sql by dropping store_products.offer_pdf.
-- Idempotent: DROP COLUMN IF EXISTS.
--
-- Entitlements are left alone on purpose. The forward migration grants
-- includes_pdf on every paid, non-refunded Year-End Review 2026
-- entitlement, and purchases that settle after 437 is applied get the
-- same flag from the product. Those two groups cannot be told apart
-- without pinning ids, so a rollback that cleared includes_pdf would
-- also take the PDF away from buyers who purchased after apply. They
-- keep the PDF.
--
-- After this rollback, product reads fall back to offer_pdf = false, so
-- new digital settlements will not grant a PDF until 437 is applied
-- again.

BEGIN;

ALTER TABLE public.store_products
  DROP COLUMN IF EXISTS offer_pdf;

COMMIT;
