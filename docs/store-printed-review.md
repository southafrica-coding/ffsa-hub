# Store: the printed Year-End Review (R 320 preorder)

Status: UI built. **The product row does not exist yet** (nothing was written to
any database). Until it is inserted and published, the Year-End Review page has
no print offer, `/store` shows nothing new, and `/store/p/yearendreview2026-print`
is a 404. Nothing breaks and nothing links to a missing page.

Replaces the "Want it in print?" interest form (#869) on the public page. The
`store_paperback_interests` table, the staff list at
`/store/admin/paperback-interest` and its CSV are untouched ("for now").

## What a buyer sees

- Year-End Review page: a "Want it in print?" card with the price (R 320), the
  line **"Printed copies can't be shipped until February 2027."**, what paying
  now means, and an "Order the printed book" link. The R 50 digital edition's
  buy box is unchanged above it.
- The printed product's own page (`/store/p/yearendreview2026-print`): the same
  line in a yellow-edged notice directly above the price and Preorder / Add to
  cart buttons, a "Ready from February 2027" line in the list, and a link back
  to the digital edition.
- Cart / checkout: a line note "Preorder, ready February 2027" and the same
  notice above the Pay section.
- `/store`: a "Printed book" + "Preorder" card at R 320, and the "Coming soon"
  band reads "…, ready February 2027. Preorder now."

## How it is fulfilled

Collect only, at the base in Potchefstroom (Toro Nations), free. Reasons:

- It is a `physical` product, so the existing flow applies unchanged: the order
  is paid, a fulfilment row is created as `preorder` (all items preorder), Media
  moves it to `to_pack` then `ready_to_collect` then `collected` (the buyer gets
  an email on each step).
- `allow_delivery = false`, like the caps. Delivery also needs the store-wide
  flat fee in `store_settings`, which is not set (the table is empty), and
  Store shipping is closed for 2026 anyway. No delivery fee was invented.
- If Jack later wants delivery from February: set a fee in Store admin, then turn
  on delivery for this product. The notice drops its "collect-only" sentence by
  itself. No code change.

## What the code guarantees

`src/lib/store/printed-edition.ts` holds the contract; `priceCart` (the one
place checkout prices anything, also used by the quote API) refuses the product
unless **all** hold, so nobody can buy it at another price or as a digital item:

- price is exactly 32000 cents (and any variant that overrides the price is
  32000 too);
- `kind = 'physical'` (settle.ts gives physical items no library entitlement and
  no codes), collectable, not sold in code packs;
- a preorder with `preorder_ships_on` in 2027-02 (so "February 2027" is true).

A row that drifts is hidden on the Year-End Review page and `/store`, and shows
"can't be ordered right now" on its own page. Coupons still work (they only take
money off the total).

## Go-live steps (not done; need a database write and Xero)

1. **Xero** (finance): create the sales item `STORE-YER-2026-PRINT` in the SA
   Xero organisation, same sales account and tax setup as `STORE-YER-2026`.
   Without it, card and EFT orders still settle, but no invoice is raised
   (`invoice_error: No Xero item code on ...`).
2. **Insert the row** (Hub Data, as a draft first). Staff can create the product
   in Store admin instead, but the admin form has no Xero item field, so the
   code would still need this SQL. Proposed SQL, **not applied**:

```sql
insert into public.store_products
  (slug, title, subtitle, description, kind, status, price_cents,
   ships, allow_collect, allow_delivery, is_preorder, preorder_ships_on,
   allow_gift, allow_code_packs, offer_pdf, sort_order, xero_item_code)
values (
  'yearendreview2026-print',
  'Year-End Review 2026 (Printed)',
  'Printed book. Ready from February 2027',
  E'The printed Year-End Review 2026: Presence that Forms, Mission that Multiplies. The same 35-page look back at the year across FFSA, as a printed book.\n\nPrinted copies can''t be shipped until February 2027. You pay now to reserve your copy, and we''ll email you when it''s ready to collect at the base in Potchefstroom (Toro Nations).',
  'physical', 'draft', 32000,
  true, true, false, true, date '2027-02-01',
  false, false, false, 81, 'STORE-YER-2026-PRINT'
)
on conflict (slug) do nothing;
```

3. Check the row, then publish:

```sql
select slug, kind, status, price_cents, ships, allow_collect, allow_delivery,
       is_preorder, preorder_ships_on, allow_code_packs, xero_item_code
from public.store_products where slug = 'yearendreview2026-print';

update public.store_products set status = 'published'
where slug = 'yearendreview2026-print' and price_cents = 32000;
```

4. No cover upload is needed: the printed pages borrow the digital edition's
   cover until staff upload one in Store admin. (Checkout lines show the title
   box until then.)

`preorder_ships_on` is `2027-02-01` only so the row validates; buyers see
"February 2027", never a day.
