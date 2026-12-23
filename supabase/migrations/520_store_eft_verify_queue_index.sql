-- ============================================================
-- 520 — EFT to verify queue index matches the queue query
-- ============================================================
-- 519's partial index excluded a revoke that had been claimed but not
-- finished (eft_revoked_at set, status still paid). The queue
-- (listEftToVerify) keeps those rows so Media can press Revoke again, and
-- it also requires payment_method = 'eft' and marked_paid_by IS NULL.
--
-- Drop and recreate so a re-run replaces 519's predicate. CREATE INDEX
-- IF NOT EXISTS would leave the old predicate in place.
--
-- Lock: DROP/CREATE INDEX take a brief lock on store_orders. lock_timeout
-- fails fast instead of queueing (just re-run).
--
-- Rollback: supabase/rollbacks/520_store_eft_verify_queue_index.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS public.store_orders_eft_to_verify_idx;

CREATE INDEX store_orders_eft_to_verify_idx
  ON public.store_orders (eft_auto_settled_at)
  WHERE status = 'paid'
    AND payment_method = 'eft'
    AND eft_auto_settled_at IS NOT NULL
    AND eft_verified_at IS NULL
    AND marked_paid_by IS NULL;

COMMIT;
