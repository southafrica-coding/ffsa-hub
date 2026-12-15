import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { cartLineSchema, priceCart } from "@/lib/store/cart";
import { coverSrcsFor } from "@/lib/store/cover";
import { checkCouponCode, couponGuessAllowed } from "@/lib/store/coupon-server";
import { couponCodeField } from "@/lib/store/coupons";
import { storeAdminClient } from "@/lib/store/db";
import { isPrintedEditionSlug, preorderReadyLabel } from "@/lib/store/printed-edition";
import type { StoreProduct, StoreVariant } from "@/lib/store/types";
import { getProductsByIds, listVariants, readPublicShippingFeeCents } from "@/services/store";
import { NO_STORE, readJson } from "../_shared";

const schema = z.object({
  lines: z.array(cartLineSchema).max(20),
  fulfilment: z.enum(["none", "delivery", "collect"]).optional(),
  couponCode: couponCodeField,
});

// POST /api/store/quote — price a cart for display, with the same rules as
// checkout. Creates nothing. Public. With a coupon code, the totals come
// back with the discount taken off (recomputed here, re-checked again at
// checkout); a code that can't be used comes back as couponError with the
// undiscounted totals.
//
// Delivery: send fulfilment "delivery" to price it (the flat fee is added
// once, after the coupon, which only ever takes money off the merchandise).
// The reply always says whether this cart CAN be delivered and what the fee
// would be, so the UI can show the choice before the buyer makes it:
//   deliveryAvailable (boolean), deliveryFeeCents (number | null: null when
//   there's nothing to ship or delivery isn't available), fulfilmentOptions.
// Address and phone are checked at checkout, not here.
export async function POST(request: Request) {
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) return NextResponse.json({ error: "Your cart couldn't be read" }, { status: 400, headers: NO_STORE });
  const { lines } = parsed.data;
  if (lines.length === 0) return NextResponse.json({ lines: [], items: [] }, { headers: NO_STORE });

  const supabase = await createClient();
  const ids = [...new Set(lines.map((l) => l.productId))];
  const [{ data: products }, { data: variants }] = await Promise.all([getProductsByIds(supabase, ids), listVariants(supabase, ids)]);
  const catalogue = { products: (products ?? []) as StoreProduct[], variants: (variants ?? []) as StoreVariant[] };
  // The admin client throws if the service-role env is missing. Build it
  // inside a try so a public quote still returns prices (covers and a
  // coupon check just drop out) instead of 500ing every cart.
  let admin = null;
  try {
    admin = storeAdminClient();
  } catch {
    admin = null;
  }
  // Uploaded cover, else the signed page-1 preview render, else null.
  const covers = admin ? await coverSrcsFor(admin, catalogue.products) : {};

  // Price each line alone too, so one bad line doesn't blank the whole cart.
  const items = lines.map((line) => {
    const one = priceCart({ lines: [line], fulfilment: "collect" }, catalogue);
    const product = catalogue.products.find((p) => p.id === line.productId);
    const variant = catalogue.variants.find((v) => v.id === line.variantId);
    return one.ok
      ? { ok: true, title: product!.title, kind: product!.kind, variant: variant?.label ?? null, quantity: one.cart.lines[0].quantity, unitCents: one.cart.lines[0].unitPriceCents, totalCents: one.cart.lines[0].lineTotalCents, ships: one.cart.lines[0].ships, preorder: product!.is_preorder ? { label: preorderReadyLabel(product!), printed: isPrintedEditionSlug(product!.slug) } : null, productId: line.productId, cover: covers[product!.id] ?? null }
      : { ok: false, title: product?.title ?? "Unavailable", error: one.error, productId: line.productId };
  });

  // The fee is the server's setting. Read it only for carts with something to ship.
  const anyShips = catalogue.products.some((p) => p.ships);
  let feeCents: number | null = null;
  if (anyShips) {
    const { feeCents: fee, error: feeErr } = await readPublicShippingFeeCents(storeAdminClient(), "POST /api/store/quote");
    if (feeErr) return NextResponse.json({ error: "We couldn't load the store. Try again.", code: "db_error" }, { status: 500, headers: NO_STORE });
    feeCents = fee;
  }
  const wantsDelivery = parsed.data.fulfilment === "delivery";
  // With no choice made, physical lines are collected at the base.
  const whole = priceCart({ lines, fulfilment: parsed.data.fulfilment ?? "collect", deliveryFeeCents: feeCents }, catalogue);
  if (!whole.ok && whole.code) {
    return NextResponse.json({ error: whole.error, code: whole.code, field: whole.field ?? "fulfilment" }, { status: 400, headers: NO_STORE });
  }
  // Can this cart be delivered at all? Priced as delivery, so the answer is the same rule checkout uses.
  const asDelivery = wantsDelivery ? whole : priceCart({ lines, fulfilment: "delivery", deliveryFeeCents: feeCents }, catalogue);
  const deliveryAvailable = asDelivery.ok;
  const needsShipping = whole.ok ? whole.cart.needsShipping : items.some((i) => "ships" in i && i.ships);

  let discountCents = 0;
  let coupon: { code: string; summary: string } | null = null;
  let couponError: string | null = null;
  if (parsed.data.couponCode && whole.ok) {
    if (!(await couponGuessAllowed(request))) {
      couponError = "Too many tries. Wait a few minutes and try again.";
    } else {
      if (!admin) {
        couponError = "We couldn't check that code. Try again in a moment.";
      } else {
        const check = await checkCouponCode(admin, parsed.data.couponCode, whole.cart);
        if (check.ok) {
          discountCents = check.discountCents;
          coupon = { code: check.coupon.code, summary: check.summary };
        } else couponError = check.error;
      }
    }
  }

  return NextResponse.json(
    {
      items,
      ok: whole.ok,
      error: whole.ok ? null : whole.error,
      subtotalCents: whole.ok ? whole.cart.subtotalCents : items.reduce((s, i) => s + ("totalCents" in i ? (i.totalCents ?? 0) : 0), 0),
      deliveryCents: whole.ok ? whole.cart.deliveryCents : 0,
      discountCents,
      totalCents: whole.ok ? whole.cart.totalCents - discountCents : null,
      coupon,
      couponError,
      needsShipping,
      deliveryAvailable,
      deliveryFeeCents: asDelivery.ok ? asDelivery.cart.deliveryCents : null,
      fulfilmentOptions: whole.ok ? whole.cart.fulfilmentOptions : [],
      fulfilment: whole.ok ? whole.cart.fulfilment : needsShipping ? "collect" : "none",
    },
    { headers: NO_STORE }
  );
}
