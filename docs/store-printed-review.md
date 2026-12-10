# Store: the printed Year-End Review (R 320 preorder, shipping R 60 or collection, from 15 February 2027)

Status: UI built. **The product row does not exist yet** (nothing was written to
any database). Until it is inserted and published, the Year-End Review page has
no print offer, `/store` shows nothing new, and `/store/p/yearendreview2026-print`
is a 404. Nothing breaks and nothing links to a missing page.

Replaces the "Want it in print?" interest form (#869) on the public page. The
`store_paperback_interests` table, the staff list at
`/store/admin/paperback-interest` and its CSV are untouched ("for now").

## Revision, 10 Dec 2026 20:37 SAST (Jack)

> "the print books need to be a seperate item for sale that offer shipping for
> 60 rand or no shipping with collection at our offices but all collection or
> shipping not available til february 15th"

So: still its own item at R 320; the buyer chooses **shipping for R 60** or
**free collection at our offices** (the base in Potchefstroom, as the rest of
the Store calls it); **neither before 15 February 2027**. The earlier
collect-only wording is gone.

## What a buyer sees

- Year-End Review page: a "Want it in print?" card with the price (R 320), a
  "Ready 15 February 2027" chip, the line **"Printed copies can't be shipped or
  collected until 15 February 2027."**, "You pay now to reserve your copy, and
  we'll email you when it's ready.", "At checkout, choose shipping in South
  Africa for R 60, or collect it free from our offices at the base in
  Potchefstroom.", and an "Order the printed book" link. The R 50 digital
  edition's buy box is unchanged above it.
- The printed product's own page (`/store/p/yearendreview2026-print`): the same
  three sentences in a yellow-edged notice directly above the price and the
  Preorder / Add to cart buttons (this is where the date and the shipping /
  collection sentence are said, once); the subtitle says the date once more;
  no list lines and nothing repeated in the description; a link back to the
  digital edition.
- Cart / checkout: a line note "Preorder, ready 15 February 2027"; the notice
  ("…can't be shipped or collected until 15 February 2027." + pay-now line)
  above the Delivery choice (so before Pay); the choice "Collect, Free"
  ("Collect from our offices at the base in Potchefstroom. We'll email you when
  it's ready.") or "Ship in South Africa, R 60"; the summary shows "Shipping
  R 60", or "Collect from our offices at the base in Potchefstroom, Free", and
  the total. Carts without the printed book (the caps) keep "Collect at base" /
  "Collect from reception in Potchefstroom".
- After payment, for orders that include the printed book only: the thanks page
  and My orders say "Shipping and collection open on 15 February 2027."; the
  order confirmation email (collection and shipping) and the "Your preorder is
  in" email say the same line; collection is worded "…collect from our offices
  at the base in Potchefstroom". Orders without the book are unchanged.
- `/store`: a "Printed book" + "Preorder" card at R 320, and the "Coming soon"
  band reads "Year-End Review 2026 (Printed), shipping or collection from
  15 February 2027. Preorder now."

## How it is fulfilled: shipping (R 60) or collection (free)

It is a `physical` product, so the existing flow applies unchanged: the order
is paid, a fulfilment row is created as `preorder` (all items preorder), and
Media moves it on: `to_pack` → `ready_to_collect` → `collected` for
collection, or `to_pack` → `shipped` → `delivered` for shipping. The buyer gets an email on
each step. Nothing should move out of `preorder` before 15 February 2027.

### The R 60, end to end

- **Priced on the server only.** `priceCart` (`src/lib/store/cart.ts`) is the
  one place checkout, the quote API and coupon validation price a cart. Its
  `deliveryFeeFor` returns `PRINTED_EDITION_DELIVERY_CENTS` (6000, in
  `printed-edition.ts`) when the cart's shipping lines are the printed book:
  once per order, however many copies. The browser never sends a fee
  (`checkoutSchema` has no fee field and strips unknown keys).
- **Only for orders with the printed book.** Other products still need their
  own `allow_delivery` and the store-wide fee in `store_settings`, exactly as
  before. The store-wide fee is not set or read differently, and no other
  product gets delivery.
- **Mixed carts.** If any shipping line can't be delivered (the caps are
  collect-only), the cart can't be delivered: the existing rule. If one day
  another deliverable product sits in the same order, the store-wide fee must
  be set and the order pays the larger of the two, once.
- **Persisted and charged.** The checkout route writes `delivery_cents = 6000`
  and `total_cents = subtotal + 6000 (− coupon)` on `store_orders` (the DB
  CHECK enforces the sum). PayFast's amount, the Stripe session's
  `unit_amount` and the EFT instructions all use `total_cents`. The Xero
  invoice adds a "Delivery" line (R 60, sales account, tax NONE) from
  `delivery_cents`, as for any delivered order. Confirmation and Media emails
  show the delivery amount. Coupons never discount the fee.
- **Checkout UI.** The public `/api/store/shipping` still reports no fee and
  delivery off (prod has none). The checkout now trusts the quote when the
  quote itself priced delivery (`deliveryFeeCents` is a number), so the
  printed book's cart shows the shipping choice. A `delivery_unavailable`
  refusal still forces collect-only.

## What the code guarantees

`src/lib/store/printed-edition.ts` holds the contract; `priceCart` refuses the
product unless **all** hold, so nobody can buy it at another price, as a
digital item, or with a promise the page doesn't make:

- price is exactly 32000 cents (and any variant that overrides the price is
  32000 too);
- `kind = 'physical'` (settle.ts gives physical items no library entitlement and
  no codes), not sold in code packs;
- ships, with **both** `allow_collect` and `allow_delivery` on (the pages
  promise both);
- a preorder with `preorder_ships_on` **exactly** `2027-02-15`. Exact on
  purpose: the date is shown on every page from one constant, and an earlier
  day in the row would let staff believe copies could go out sooner. Changing
  the date means changing `PRINTED_READY_ON` and the row together.

A row that drifts is hidden on the Year-End Review page and `/store`, and shows
"can't be ordered right now" on its own page. Coupons still work (they only take
money off the merchandise).

## Go-live steps (not done; need a database write and Xero)

1. **Xero** (finance): create the sales item `STORE-YER-2026-PRINT` in the SA
   Xero organisation, same sales account and tax setup as `STORE-YER-2026`.
   Without it, card and EFT orders still settle, but no invoice is raised
   (`invoice_error: No Xero item code on ...`). Delivery needs no Xero item: it
   is posted as a "Delivery" line to the sales account, like every Store
   delivery.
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
  'Printed book. Ready from 15 February 2027',
  'The printed Year-End Review 2026: Presence that Forms, Mission that Multiplies. The same 35-page look back at the year across FFSA, as a printed book.',
  'physical', 'draft', 32000,
  true, true, true, true, date '2027-02-15',
  false, false, false, 81, 'STORE-YER-2026-PRINT'
)
on conflict (slug) do nothing;
```

   Leave `delivery_fee_cents` at its default 0: the R 60 is a server constant,
   not read from the row, and the store-wide `store_settings` fee stays unset.

3. Check the row, then publish:

```sql
select slug, kind, status, price_cents, ships, allow_collect, allow_delivery,
       is_preorder, preorder_ships_on, allow_code_packs, xero_item_code
from public.store_products where slug = 'yearendreview2026-print';

update public.store_products set status = 'published'
where slug = 'yearendreview2026-print' and price_cents = 32000
  and allow_delivery and allow_collect and preorder_ships_on = date '2027-02-15';
```

4. No cover upload is needed: the printed pages borrow the digital edition's
   cover until staff upload one in Store admin. (Checkout lines show the title
   box until then.)

Emails and after-payment pages (`emails.ts`, `fulfil.ts` and the staff
fulfilment route are backend-owned; the change is small): orders that include
the printed book get one extra line, "Shipping and collection open on
15 February 2027." Order lines carry a product id, not a slug, so
`src/lib/store/printed-order.ts` looks the printed product's id up by slug
(read-only, never throws; if it fails the line is simply left out). No new
column and no database write.

Not changed here (review notes left for later): a book plus a cap in one order
becomes `to_pack`, there is no per-order quantity cap, and nothing stops staff
moving a printed order out of `preorder` before 15 February 2027.
