-- Reverses 437_store_offer_pdf.sql. Restores the two backfilled
-- entitlements and drops store_products.offer_pdf.

BEGIN;

UPDATE public.store_entitlements
   SET includes_pdf = false
 WHERE id IN (
        '2538fa03-6f60-43cf-9012-0c25618e5066',
        'ef6a2505-2a3e-4028-8935-f49ea35aeea2'
      )
   AND product_id = '3f00ea86-a269-4bd5-ae9d-fec6f91a01a6'
   AND source = 'purchase'
   AND includes_pdf = true;

ALTER TABLE public.store_products
  DROP COLUMN IF EXISTS offer_pdf;

COMMIT;
