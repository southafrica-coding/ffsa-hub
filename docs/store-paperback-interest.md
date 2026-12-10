# Store: printed paperback "express interest"

> **10 Dec 2026:** the public interest card was removed from the Year-End Review
> page and replaced by a buyable printed edition (R 320 preorder, see
> `docs/store-printed-review.md`). The table below, the staff list and the CSV are
> kept as they are, "for now". `PaperbackInterest` and its server action are no
> longer used by any page; re-add them to `p/[slug]/page.tsx` to bring the form back.

Status: UI built, **storage not created**. Until the table below exists, the
product page shows the form but submissions say "not available yet", and the
staff page shows a calm "Not available yet" state. Nothing is written anywhere.

## What it does

- `/store/p/yearendreview2026` shows a "Printed paperback" card under the buy
  box. Same cover as the digital review. Name + email only. No checkout, no
  charge, no price promise ("around R 50, but that isn't final").
- `/store/admin/paperback-interest` (store staff, `storeAdminGuard`) lists
  everyone who asked, with a CSV download. Nothing is emailed from the Hub;
  staff email the payment window by hand once copies and the final price exist.
- The only module that knows the storage shape is `src/lib/store/paperback-interest.ts`.
- Which products offer a paperback is a constant in that module
  (`PAPERBACK_PRODUCTS`, keyed by slug), because a DB flag would need a migration.

## Why not an existing table

- `form_submissions` / forms: CRM-shaped (writes contacts and consent), needs a
  seeded form row, readable only by admin/comms roles, and its comms labels
  risk this list being used for marketing. Not clearly intended for this.
- `store_orders`: an order is a payment record. This is explicitly not an order.

## Proposed table (NOT a migration; for Hub Backend to review)

```sql
create table public.store_paperback_interests (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.store_products(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  email       text not null check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
  source      text check (source is null or char_length(source) <= 64),
  created_at  timestamptz not null default now(),
  unique (product_id, email)
);
create index store_paperback_interests_product_created_idx
  on public.store_paperback_interests (product_id, created_at desc);

alter table public.store_paperback_interests enable row level security;
revoke all on public.store_paperback_interests from anon, authenticated;
grant select on public.store_paperback_interests to authenticated;

-- Staff who can view the store can read. Nobody but the service role writes.
create policy store_paperback_interests_select on public.store_paperback_interests
  for select to authenticated using (public.store_can_view());
```

- Insert: service role only, from the server action
  `src/app/(public)/store/p/[slug]/paperback-action.ts` (honeypot, per-IP rate
  limit, published-product check, refuses on preview deployments). No
  anon/authenticated insert, update or delete policies.
- Read: store staff via `store_can_view()` (same helper as the other store tables).
- Duplicate (`product_id`, `email`) raises 23505. The server treats that as
  success and returns the same `{ status: "saved" }` as a new sign-up, so
  neither the response nor the page reveals whether an email was already on
  the list.
- Contains personal information (POPIA): name and email, used only to tell the
  person when the paperback can be bought.
