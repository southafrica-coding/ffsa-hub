# Store flat-fee shipping (server side)

One flat delivery fee per order, store-wide, South Africa only. Pickup at the
base is always free.

## Rules
- `fulfilment: "delivery"` is allowed only when the cart has something that
  ships (a physical or Print + Digital line bought for yourself) and EVERY such
  line's product has `allow_delivery = true`. Digital lines ride along.
  Otherwise 400 `delivery_unavailable`. Delivery is also unavailable when the
  `store_settings` row isn't there yet, or the table hasn't been created
  (migration not applied).
- Delivery needs a phone (normalised to `+27…`) and a full SA address
  (line1, city, province of the nine, 4-digit postal code; line2 and suburb
  optional). Country is fixed to ZA server-side and is not a buyer field. If
  `delivery_address.country` is sent, the only accepted value is exactly `ZA`;
  anything else is 400 `invalid_country`. The stored address always has
  `country: "ZA"`.
- `total = subtotal + delivery_fee - coupon`. The coupon only ever discounts
  the merchandise (DB check `discount_cents <= subtotal_cents`), so a 100% code
  still leaves the fee to pay (the order is only "free" when the total is R0,
  which needs a fee of R0). The fee is read on the server; nothing the client
  sends can set it.
- `store_orders.delivery_cents`, `delivery_address` and `fulfilment_method` are
  written by the checkout route; PayFast, Stripe and EFT use `total_cents`.

## Where the fee lives
The fee is the single `shipping_fee_cents` value on `public.store_settings`
(`id = true`). `services/store.ts` (`getShippingSettings` /
`getShippingFeeCents` / `setShippingFeeCents`) reads and upserts that row.
Product forms never write a fee. `allow_delivery` stays opt-in per product,
off by default.

- No row (table exists but is empty): delivery is unavailable on public
  routes. Admin GET returns `{ feeCents: null }`. Admin PATCH upserts the row
  (including a fee of 0, which means free delivery).
- Table missing (migration not applied): admin GET/PATCH return 503
  `{ error, code: "store_settings_unavailable" }`. Public GET, quote, coupon
  validate and checkout stay up: `deliveryEnabled` is false, a delivery
  request is 400 `delivery_unavailable`. The miss is logged once.
- Public fee reads use the service-role client, the same pattern as store
  coupons and cover URLs. There is no public/anon SELECT policy. Staff admin
  GET/PATCH use the session client, so RLS must allow `store.view` to SELECT
  and `store.manage` to INSERT and UPDATE (upsert).

Migration 425 (`supabase/migrations/425_store_settings.sql`) is written and
unapplied. Do not apply it; applying is Jack's call.

## Schema for Hub Data (do not apply)

No seed `INSERT`: an empty table means delivery is off until an admin sets
the fee (0 is a valid "free delivery" setting, so a seed row of 0 would
turn delivery on immediately).

```sql
-- Migration 425 (supabase/migrations/425_store_settings.sql). Not applied.
CREATE TABLE IF NOT EXISTS public.store_settings (
  id                  boolean PRIMARY KEY DEFAULT true CHECK (id),   -- single row, like equipment_settings
  shipping_fee_cents  integer NOT NULL DEFAULT 0 CHECK (shipping_fee_cents BETWEEN 0 AND 1000000),
  updated_by          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_settings FROM PUBLIC, anon, authenticated;

-- Staff session: admin GET (store.view) and admin PATCH upsert (store.manage).
-- No GRANT or policy for anon: public checkout reads the fee with the
-- service-role client (same pattern as store coupons and cover URLs).
GRANT SELECT ON public.store_settings TO authenticated;
GRANT INSERT, UPDATE ON public.store_settings TO authenticated;

CREATE POLICY "store settings: staff read"
  ON public.store_settings FOR SELECT TO authenticated
  USING (public.store_can_view());

CREATE POLICY "store settings: staff update"
  ON public.store_settings FOR UPDATE TO authenticated
  USING (public.store_can_manage())
  WITH CHECK (public.store_can_manage());

CREATE POLICY "store settings: staff insert"
  ON public.store_settings FOR INSERT TO authenticated
  WITH CHECK (public.store_can_manage());

GRANT ALL ON public.store_settings TO service_role;
```
