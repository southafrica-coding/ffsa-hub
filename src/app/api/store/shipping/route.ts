import { NextResponse } from "next/server";
import { storeAdminClient } from "@/lib/store/db";
import { DELIVERY_COUNTRY, SA_PROVINCES } from "@/lib/store/shipping";
import { anyPublishedDeliveryProduct, readPublicShippingFeeCents } from "@/services/store";
import { NO_STORE } from "../_shared";

// GET /api/store/shipping — public. What the checkout needs to draw the
// delivery option before there is a cart:
//   200 { country: "ZA", provinces: [...nine names], feeCents, deliveryEnabled }
// feeCents is the flat, store-wide delivery fee in cents (null when the
// setting isn't available yet). deliveryEnabled is true when the fee is
// configured and at least one published product can be delivered.
// Whether THIS cart can be delivered is on POST /api/store/quote
// (deliveryAvailable, deliveryFeeCents). The server re-prices at checkout.
//
// Uses the service-role client, same as coupons and cover URLs: there is
// no public RLS policy on store_settings. A missing table (migration not
// applied) stays up: feeCents is null and deliveryEnabled is false.
export async function GET() {
  const admin = storeAdminClient();
  const { feeCents, error } = await readPublicShippingFeeCents(admin, "GET /api/store/shipping");
  if (error) return NextResponse.json({ error: "We couldn't load the store. Try again.", code: "db_error" }, { status: 500, headers: NO_STORE });
  const deliveryEnabled = feeCents != null && (await anyPublishedDeliveryProduct(admin));
  return NextResponse.json(
    { country: DELIVERY_COUNTRY, provinces: SA_PROVINCES, feeCents, deliveryEnabled },
    { headers: NO_STORE }
  );
}
