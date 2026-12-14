-- Rollback for 519_store_eft_autosettle.sql
-- Deploy the app WITHOUT the auto-settle code first (or accept that EFT proof
-- uploads fall back to "pending until Mark paid" the moment the columns go).
-- Any order still waiting in the EFT to verify queue keeps its access and
-- stays 'paid'; list them before rolling back so Media can check the bank:
--   select reference, buyer_email, total_cents, eft_auto_settled_at
--     from public.store_orders
--    where eft_auto_settled_at is not null and eft_verified_at is null and eft_revoked_at is null;

BEGIN;

SET LOCAL lock_timeout = '5s';

drop index if exists public.store_orders_eft_to_verify_idx;
alter table public.store_orders drop constraint if exists store_orders_eft_verify_check;
alter table public.store_orders
  drop column if exists eft_revoked_by,
  drop column if exists eft_revoked_at,
  drop column if exists eft_verified_by,
  drop column if exists eft_verified_at,
  drop column if exists eft_auto_settled_at;

COMMIT;
