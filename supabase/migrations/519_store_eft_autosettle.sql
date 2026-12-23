-- ============================================================
-- 519 — Store: EFT orders paid on proof, then verified or revoked
-- ============================================================
-- Jack, 14 Dec 2026: an EFT buyer gets their purchase as soon as they upload
-- proof of payment, without waiting for Media. The order is settled (status
-- 'paid', as today) and stamped eft_auto_settled_at in the same guarded
-- UPDATE. It then waits in Store admin's "EFT to verify" queue until Media
--   * confirms the money arrived  → eft_verified_at / eft_verified_by, or
--   * revokes it                  → eft_revoked_at / eft_revoked_by, access
--                                   removed, status back to 'pending'.
--
-- Additive only: five nullable columns, one CHECK
-- (store_orders_eft_verify_check: verified and revoked are exclusive, neither
-- happens without auto-settle, and auto-settle is EFT only), one partial
-- index, comments. No backfill: every existing order keeps NULLs, which
-- reads as "settled the old way" (Mark paid / card / free) and never enters
-- the queue. No status change, no policy or grant change (store_orders'
-- existing staff UPDATE policy and table grants already cover new columns;
-- the app writes them with the service role).
--
-- Locks: ADD COLUMN of nullable columns with no default is catalogue-only.
-- The CHECK is validated against existing rows (all NULL, so it passes).
-- Both take a brief ACCESS EXCLUSIVE lock; lock_timeout fails fast instead
-- of queueing behind a long query (just re-run).
--
-- Safe in either order with the app:
--   * App before 519: the upload route's guarded UPDATE names
--     eft_auto_settled_at, Postgres rejects it (42703) as a whole, nothing
--     changes, and the order stays pending for Mark paid exactly as today.
--     The queue page and Confirm / Revoke say "needs migration 519".
--   * 519 before the app: nothing reads or writes the columns; all NULL.
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

alter table public.store_orders
  add column if not exists eft_auto_settled_at timestamptz,
  add column if not exists eft_verified_at     timestamptz,
  add column if not exists eft_verified_by     uuid references public.users (id) on delete set null,
  add column if not exists eft_revoked_at      timestamptz,
  add column if not exists eft_revoked_by      uuid references public.users (id) on delete set null;

-- A verified order can't also be revoked, and neither happens to an order
-- that wasn't paid on proof.
alter table public.store_orders
  drop constraint if exists store_orders_eft_verify_check;
alter table public.store_orders
  add constraint store_orders_eft_verify_check check (
    (eft_verified_at is null or eft_revoked_at is null)
    and (eft_auto_settled_at is not null or (eft_verified_at is null and eft_revoked_at is null))
    and (eft_auto_settled_at is null or payment_method = 'eft')
  );

-- The "EFT to verify" queue: small, read on every Store admin load.
create index if not exists store_orders_eft_to_verify_idx
  on public.store_orders (eft_auto_settled_at)
  where status = 'paid' and eft_auto_settled_at is not null and eft_verified_at is null and eft_revoked_at is null;

comment on column public.store_orders.eft_auto_settled_at is 'EFT settled on the buyer''s proof upload, before anyone checked the bank (519). Set once, in the guarded pending→paid UPDATE.';
comment on column public.store_orders.eft_verified_at is 'Media confirmed the EFT reflected in the bank (Confirm received, 519).';
comment on column public.store_orders.eft_verified_by is 'Who pressed Confirm received.';
comment on column public.store_orders.eft_revoked_at is 'Media found no EFT and took the access back; the order is pending again (Revoke, 519).';
comment on column public.store_orders.eft_revoked_by is 'Who pressed Revoke.';

COMMIT;
