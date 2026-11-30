-- Store: a product can include the clean low-res PDF without being
-- Print + Digital. Year-End Review 2026 (digital) turns this on, and
-- the two existing paid purchases are backfilled so those buyers can
-- download it too. Do not apply until Jack says so.

BEGIN;

ALTER TABLE public.store_products
  ADD COLUMN IF NOT EXISTS offer_pdf boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.store_products.offer_pdf IS
  'When true, a digital or subscription product includes the same clean low-res PDF as Print + Digital. Bundle products always include the PDF, whether this flag is set or not.';

UPDATE public.store_products
   SET offer_pdf = true,
       updated_at = now()
 WHERE id = '3f00ea86-a269-4bd5-ae9d-fec6f91a01a6'
   AND slug = 'yearendreview2026';

-- Existing paid Year-End Review 2026 purchases: ST-Z53H9S and ST-V2NCW5.
UPDATE public.store_entitlements
   SET includes_pdf = true
 WHERE id IN (
        '2538fa03-6f60-43cf-9012-0c25618e5066',
        'ef6a2505-2a3e-4028-8935-f49ea35aeea2'
      )
   AND product_id = '3f00ea86-a269-4bd5-ae9d-fec6f91a01a6'
   AND source = 'purchase'
   AND revoked_at IS NULL
   AND includes_pdf = false;

COMMIT;
