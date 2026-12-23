-- ============================================================
-- FFSA Hub — Rollback 520: EFT to verify queue index
--
-- Restores the partial index to its migration 519 predicate (paid on proof,
-- not yet verified, not yet revoked). A half-finished revoke then falls out
-- of that index; the queue query can still find it with a scan.
-- Idempotent. Run on prod only with Jack's explicit OK.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS public.store_orders_eft_to_verify_idx;

CREATE INDEX store_orders_eft_to_verify_idx
  ON public.store_orders (eft_auto_settled_at)
  WHERE status = 'paid'
    AND eft_auto_settled_at IS NOT NULL
    AND eft_verified_at IS NULL
    AND eft_revoked_at IS NULL;

COMMIT;
