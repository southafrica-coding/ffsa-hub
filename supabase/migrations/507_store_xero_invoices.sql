-- ============================================================
-- 507 — Store orders remember their Xero invoice
-- ============================================================
-- The Store now emails each buyer an invoice from the Hub with the Xero
-- PDF attached (card orders once paid, EFT orders at checkout). The order
-- keeps the Xero invoice it was given, so an order is never invoiced twice,
-- and staff can see when it was emailed or why it failed.
--
-- Additive only. Nothing reads these until STORE_XERO_INVOICES_ENABLED=1.
-- ============================================================

alter table public.store_orders
  add column if not exists xero_invoice_id     text,
  add column if not exists xero_invoice_number text,
  add column if not exists xero_payment_id     text,
  add column if not exists invoice_emailed_at  timestamptz,
  add column if not exists invoice_error       text;

-- One order, one invoice; and one invoice, one order.
create unique index if not exists store_orders_xero_invoice_id_key
  on public.store_orders (xero_invoice_id)
  where xero_invoice_id is not null;

comment on column public.store_orders.xero_invoice_id is 'Xero (SA org) invoice raised for this order by the Hub. Never invoiced twice.';
comment on column public.store_orders.invoice_error is 'Last error raising, paying or emailing the Xero invoice. Null when fine.';
