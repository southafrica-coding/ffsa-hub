-- Store: a product can include the clean low-res PDF without being
-- Print + Digital. Year-End Review 2026 (digital) turns this on, and
-- paid, non-refunded entitlements for that product that have an
-- order_item_id are backfilled so those buyers can download it too.
-- Redeemed gifts that only have a code_id are not included. Do not
-- apply until Jack says so.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS; the product UPDATE is a no-op
-- once offer_pdf is already true; the entitlement UPDATE only touches
-- rows that are still includes_pdf = false.

BEGIN;

ALTER TABLE public.store_products
  ADD COLUMN IF NOT EXISTS offer_pdf boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.store_products.offer_pdf IS
  'When true, a digital or subscription product includes the same clean low-res PDF as Print + Digital. Bundle products always include the PDF, whether this flag is set or not.';

UPDATE public.store_products
   SET offer_pdf = true,
       updated_at = now()
 WHERE id = '3f00ea86-a269-4bd5-ae9d-fec6f91a01a6'
   AND slug = 'yearendreview2026'
   AND offer_pdf IS DISTINCT FROM true;

-- Every paid, non-refunded Year-End Review 2026 entitlement tied to a
-- paid order item (order_item_id). Redeemed gifts that only have a
-- code_id, and no order_item_id, are not included. A purchase that
-- settles between now and apply is included. Refunded / revoked rows
-- are not.
UPDATE public.store_entitlements e
   SET includes_pdf = true
  FROM public.store_order_items i
  JOIN public.store_orders o ON o.id = i.order_id
 WHERE e.order_item_id = i.id
   AND e.product_id = '3f00ea86-a269-4bd5-ae9d-fec6f91a01a6'
   AND e.revoked_at IS NULL
   AND e.includes_pdf = false
   AND o.status = 'paid';

COMMIT;
