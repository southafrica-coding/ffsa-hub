-- Proposed pgTAP for 519 (for Hub Data: supabase/tests/519_store_eft_autosettle.test.sql)
begin;
select plan(15);

select has_column('public', 'store_orders', 'eft_auto_settled_at', 'eft_auto_settled_at exists');
select col_type_is('public', 'store_orders', 'eft_auto_settled_at', 'timestamp with time zone', 'eft_auto_settled_at is timestamptz');
select col_is_null('public', 'store_orders', 'eft_auto_settled_at', 'eft_auto_settled_at is nullable');
select has_column('public', 'store_orders', 'eft_verified_at', 'eft_verified_at exists');
select has_column('public', 'store_orders', 'eft_verified_by', 'eft_verified_by exists');
select fk_ok('public', 'store_orders', 'eft_verified_by', 'public', 'users', 'id');
select has_column('public', 'store_orders', 'eft_revoked_at', 'eft_revoked_at exists');
select has_column('public', 'store_orders', 'eft_revoked_by', 'eft_revoked_by exists');
select fk_ok('public', 'store_orders', 'eft_revoked_by', 'public', 'users', 'id');
select has_index('public', 'store_orders', 'store_orders_eft_to_verify_idx', 'queue index exists');
-- 520: the partial index matches listEftToVerify (paid EFT, auto-settled, not
-- verified, not marked paid by hand). A half-finished revoke stays in it.
select ok(
  position('marked_paid_by IS NULL' in pg_get_indexdef('public.store_orders_eft_to_verify_idx'::regclass)) > 0
  AND position('payment_method' in pg_get_indexdef('public.store_orders_eft_to_verify_idx'::regclass)) > 0
  AND position('eft_revoked_at IS NULL' in pg_get_indexdef('public.store_orders_eft_to_verify_idx'::regclass)) = 0,
  '520 queue index matches listEftToVerify'
);

-- Fixture order (made-up, rolled back).
insert into public.store_orders (id, reference, buyer_email, buyer_name, status, payment_method, subtotal_cents, total_cents)
values ('00000000-0000-4000-8000-00000000e519', 'ST-T519AA', 'buyer519@example.org', 'Example Buyer', 'pending', 'eft', 15000, 15000);

-- The guarded settle claims once.
update public.store_orders set status = 'paid', paid_at = now(), eft_auto_settled_at = now()
 where id = '00000000-0000-4000-8000-00000000e519' and status = 'pending' and eft_auto_settled_at is null;
select is((select count(*)::int from public.store_orders where id = '00000000-0000-4000-8000-00000000e519' and eft_auto_settled_at is not null), 1, 'auto-settle stamped');

-- Verified and revoked can't both be set.
select throws_ok(
  $$update public.store_orders set eft_verified_at = now(), eft_revoked_at = now() where id = '00000000-0000-4000-8000-00000000e519'$$,
  '23514', null, 'verified and revoked are exclusive'
);
-- Only paid-on-proof orders can be verified.
insert into public.store_orders (id, reference, buyer_email, buyer_name, status, payment_method, subtotal_cents, total_cents)
values ('00000000-0000-4000-8000-00000000e520', 'ST-T519AB', 'buyer519@example.org', 'Example Buyer', 'paid', 'eft', 15000, 15000);
select throws_ok(
  $$update public.store_orders set eft_verified_at = now() where id = '00000000-0000-4000-8000-00000000e520'$$,
  '23514', null, 'an order not paid on proof cannot be verified'
);
-- Card orders can't be flagged paid-on-proof.
select throws_ok(
  $$insert into public.store_orders (reference, buyer_email, buyer_name, status, payment_method, subtotal_cents, total_cents, eft_auto_settled_at)
    values ('ST-T519AC', 'buyer519@example.org', 'Example Buyer', 'paid', 'payfast', 100, 100, now())$$,
  '23514', null, 'only EFT orders are paid on proof'
);

select * from finish();
rollback;
