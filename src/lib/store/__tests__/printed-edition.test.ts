import { describe, expect, it } from "vitest";
import { checkoutSchema, deliveryFeeFor, priceCart } from "../cart";
import {
  digitalSlugForPrinted,
  isPrintedEditionSlug,
  preorderReadyLabel,
  printedEditionIssue,
  printedEditionSlugFor,
  PRINTED_EDITION_DELIVERY_CENTS,
  PRINTED_EDITION_PRICE_CENTS,
  PRINTED_FULFILMENT,
  PRINTED_COLLECT_PLACE,
  PRINTED_OPENS_LINE,
  PRINTED_NOT_SHIPPED,
  PRINTED_READY_ON,
  productKindLabel,
} from "../printed-edition";
import { planSettlement } from "../settle";
import { bundle, catalogue, hoodie, IDS, review, tee } from "../testing/fixtures";
import type { StoreOrder, StoreOrderItem, StoreProduct, StoreVariant } from "../types";

const PRINT_ID = "00000000-0000-4000-8000-0000000000b1";
/** The row as it should be inserted (docs/store-printed-review.md). */
const printed: StoreProduct = {
  ...tee,
  id: PRINT_ID,
  slug: "yearendreview2026-print",
  title: "Year-End Review 2026 (Printed)",
  price_cents: 32000,
  is_preorder: true,
  preorder_ships_on: "2027-02-15",
  allow_collect: true,
  allow_delivery: true,
  allow_gift: false,
};
const cat = (p: StoreProduct, variants: StoreVariant[] = []) => ({ products: [...catalogue.products, p], variants: [...catalogue.variants, ...variants] });
const line = { productId: PRINT_ID, quantity: 1, purpose: "self" as const };

describe("printed Year-End Review: the row contract", () => {
  it("is R 320 exactly, 32000 cents", () => {
    expect(PRINTED_EDITION_PRICE_CENTS).toBe(32000);
    expect(printedEditionIssue(printed)).toBeNull();
  });

  it("links the digital and printed slugs both ways", () => {
    expect(printedEditionSlugFor("yearendreview2026")).toBe("yearendreview2026-print");
    expect(digitalSlugForPrinted("yearendreview2026-print")).toBe("yearendreview2026");
    expect(isPrintedEditionSlug("yearendreview2026-print")).toBe(true);
    expect(isPrintedEditionSlug("yearendreview2026")).toBe(false);
    expect(printedEditionSlugFor("ffsa-cap-brown")).toBeNull();
  });

  it("flags every way the row could drift", () => {
    expect(printedEditionIssue({ ...printed, price_cents: 31999 })).toMatch(/R 320/);
    expect(printedEditionIssue({ ...printed, price_cents: 5000 })).toMatch(/R 320/);
    expect(printedEditionIssue(printed, 5000)).toMatch(/R 320/); // a variant price
    expect(printedEditionIssue({ ...printed, kind: "digital" })).toMatch(/physical/);
    expect(printedEditionIssue({ ...printed, kind: "bundle" })).toMatch(/physical/);
    expect(printedEditionIssue({ ...printed, ships: false })).toMatch(/shipping and collection/);
    expect(printedEditionIssue({ ...printed, allow_collect: false })).toMatch(/shipping and collection/);
    expect(printedEditionIssue({ ...printed, allow_delivery: false })).toMatch(/shipping and collection/);
    expect(printedEditionIssue({ ...printed, allow_code_packs: true })).toMatch(/code packs/);
    expect(printedEditionIssue({ ...printed, is_preorder: false })).toMatch(/15 February 2027/);
    expect(printedEditionIssue({ ...printed, preorder_ships_on: null })).toMatch(/15 February 2027/);
    // Exactly the 15th: an earlier day would let staff hand copies over before Jack's date.
    for (const d of ["2027-02-01", "2027-02-14", "2027-02-16", "2027-03-01", "2026-02-15"]) {
      expect(printedEditionIssue({ ...printed, preorder_ships_on: d })).toMatch(/15 February 2027/);
    }
    expect(PRINTED_READY_ON).toBe("2027-02-15");
  });

  it("ignores every other product", () => {
    expect(printedEditionIssue(tee)).toBeNull();
    expect(printedEditionIssue(review, 1)).toBeNull();
  });
});

describe("printed Year-End Review: checkout pricing", () => {
  it("charges exactly 32000 cents, collected free at the base, as a physical preorder", () => {
    const r = priceCart({ lines: [line], fulfilment: "collect" }, cat(printed));
    expect(r.ok && r.cart).toMatchObject({ subtotalCents: 32000, totalCents: 32000, deliveryCents: 0, fulfilment: "collect", needsShipping: true, fulfilmentOptions: ["collect", "delivery"] });
  });

  it("shipping is R 60, once per order, with no store-wide fee set", () => {
    expect(PRINTED_EDITION_DELIVERY_CENTS).toBe(6000);
    for (const deliveryFeeCents of [undefined, null]) {
      const r = priceCart({ lines: [line], fulfilment: "delivery", deliveryFeeCents }, cat(printed));
      expect(r.ok && r.cart).toMatchObject({ subtotalCents: 32000, deliveryCents: 6000, totalCents: 38000, fulfilment: "delivery" });
    }
    const three = priceCart({ lines: [{ ...line, quantity: 3 }], fulfilment: "delivery" }, cat(printed));
    expect(three.ok && three.cart).toMatchObject({ subtotalCents: 96000, deliveryCents: 6000, totalCents: 102000 });
  });

  it("ignores the store-wide fee for the printed book (R 0 or R 99 there, still R 60)", () => {
    for (const fee of [0, 9900]) {
      const r = priceCart({ lines: [line], fulfilment: "delivery", deliveryFeeCents: fee }, cat(printed));
      expect(r.ok && r.cart.deliveryCents).toBe(6000);
    }
  });

  it("with a digital edition in the cart: still R 60 once (digital lines ride along)", () => {
    const r = priceCart({ lines: [line, { productId: IDS.review, quantity: 1, purpose: "self" }], fulfilment: "delivery" }, cat(printed));
    expect(r.ok && r.cart).toMatchObject({ subtotalCents: 47000, deliveryCents: 6000, totalCents: 53000 });
  });

  it("a cart with the printed book and something collect-only (like the caps) can't be shipped", () => {
    const tshirt = { productId: IDS.tee, variantId: IDS.teeM, quantity: 1, purpose: "self" as const };
    const quoteLike = priceCart({ lines: [line, tshirt], fulfilment: "collect" }, cat(printed));
    expect(quoteLike.ok && quoteLike.cart.fulfilmentOptions).toEqual(["collect"]);
    const r = priceCart({ lines: [line, tshirt], fulfilment: "delivery", deliveryFeeCents: 9900 }, cat(printed));
    expect(r).toMatchObject({ ok: false, code: "delivery_unavailable" });
  });

  it("carts without the printed book never get R 60; their rule is unchanged", () => {
    const tshirt = { productId: IDS.tee, variantId: IDS.teeM, quantity: 1, purpose: "self" as const };
    // Collect-only products (the caps today): no delivery, fee or no fee.
    expect(priceCart({ lines: [tshirt], fulfilment: "delivery", deliveryFeeCents: 6000 }, cat(printed))).toMatchObject({ ok: false, code: "delivery_unavailable" });
    // A product that allows delivery still needs the store-wide fee, and pays exactly that.
    const deliverableTee = { ...tee, allow_delivery: true };
    const c = { products: [...catalogue.products.filter((p) => p.id !== IDS.tee), deliverableTee, printed], variants: catalogue.variants };
    expect(priceCart({ lines: [tshirt], fulfilment: "delivery", deliveryFeeCents: null }, c)).toMatchObject({ ok: false, code: "delivery_unavailable" });
    const r = priceCart({ lines: [tshirt], fulfilment: "delivery", deliveryFeeCents: 8500 }, c);
    expect(r.ok && r.cart.deliveryCents).toBe(8500);
  });

  it("deliveryFeeFor: once per order; mixed with another deliverable item it needs the store fee and charges the larger, once", () => {
    const P = { product: printed };
    const T = { product: { ...tee, allow_delivery: true } };
    expect(deliveryFeeFor([P], null)).toBe(6000);
    expect(deliveryFeeFor([P, P], 0)).toBe(6000);
    expect(deliveryFeeFor([T], null)).toBeNull();
    expect(deliveryFeeFor([T], 8500)).toBe(8500);
    expect(deliveryFeeFor([P, T], null)).toBeNull();
    expect(deliveryFeeFor([P, T], 4000)).toBe(6000);
    expect(deliveryFeeFor([P, T], 9900)).toBe(9900);
    expect(deliveryFeeFor([{ product: bundle }], -1)).toBeNull();
  });

  it("the browser can't send a fee: checkout input drops it", () => {
    const parsed = checkoutSchema.parse({
      lines: [line],
      buyer: { name: "Example Buyer", email: "buyer@example.org", phone: "0821234567" },
      fulfilment: "delivery",
      deliveryFeeCents: 0,
      delivery_cents: 0,
      totalCents: 1,
    });
    expect(parsed).not.toHaveProperty("deliveryFeeCents");
    expect(parsed).not.toHaveProperty("delivery_cents");
    expect(parsed).not.toHaveProperty("totalCents");
  });

  it("two copies are 64000, no other price", () => {
    const r = priceCart({ lines: [{ ...line, quantity: 2 }] }, cat(printed));
    expect(r.ok && r.cart.totalCents).toBe(64000);
  });

  it("refuses to sell it at any other price", () => {
    for (const cents of [0, 5000, 31999, 32001, 37500]) {
      const r = priceCart({ lines: [line] }, cat({ ...printed, price_cents: cents }));
      expect(r).toEqual({ ok: false, error: "Year-End Review 2026 (Printed) can't be ordered right now" });
    }
  });

  it("refuses a variant that changes the price", () => {
    const v: StoreVariant = { id: "00000000-0000-4000-8000-0000000000b2", product_id: PRINT_ID, label: "Copy", sku: null, price_cents: 5000, stock: null, active: true, sort_order: 1 };
    const r = priceCart({ lines: [{ ...line, variantId: v.id }] }, cat(printed, [v]));
    expect(r.ok).toBe(false);
  });

  it("refuses it as a digital product, a gift or a code pack", () => {
    expect(priceCart({ lines: [line] }, cat({ ...printed, kind: "digital" })).ok).toBe(false);
    expect(priceCart({ lines: [line] }, cat({ ...printed, kind: "bundle" })).ok).toBe(false);
    expect(priceCart({ lines: [{ ...line, purpose: "gift", giftEmail: "a@example.org" }] }, cat({ ...printed, allow_gift: true })).ok).toBe(false);
    expect(priceCart({ lines: [{ ...line, purpose: "code_pack", quantity: 5 }] }, cat({ ...printed, allow_code_packs: true })).ok).toBe(false);
  });

  it("other products are untouched (a hoodie preorder still prices)", () => {
    expect(priceCart({ lines: [{ productId: IDS.hoodie, quantity: 1, purpose: "self" }] }, catalogue).ok).toBe(true);
  });
});

describe("printed Year-End Review: after payment", () => {
  const order: Pick<StoreOrder, "buyer_email" | "buyer_user_id" | "fulfilment_method"> = { buyer_email: "buyer@example.org", buyer_user_id: null, fulfilment_method: "collect" };
  const item: StoreOrderItem = { id: "i1", order_id: "o1", product_id: PRINT_ID, variant_id: null, title: printed.title, variant_label: null, quantity: 1, unit_price_cents: 32000, purpose: "self", gift_recipient_email: null, gift_message: null };

  it("grants no library entitlement or code, and waits as a preorder to collect", () => {
    const plan = planSettlement(order, [item], [printed]);
    expect(plan.entitlements).toEqual([]);
    expect(plan.codes).toEqual([]);
    expect(plan.fulfilment).toEqual({ method: "collect", status: "preorder" });
  });

  it("a shipped order waits as a preorder to post", () => {
    const plan = planSettlement({ ...order, fulfilment_method: "delivery" }, [item], [printed]);
    expect(plan.entitlements).toEqual([]);
    expect(plan.fulfilment).toEqual({ method: "delivery", status: "preorder" });
  });
});

describe("printed Year-End Review: words", () => {
  it("says 15 February 2027, for shipping and collection alike", () => {
    expect(PRINTED_NOT_SHIPPED).toBe("Printed copies can't be shipped or collected until 15 February 2027.");
    expect(PRINTED_OPENS_LINE).toBe("Shipping and collection open on 15 February 2027.");
    expect(preorderReadyLabel(printed)).toBe("15 February 2027");
  });

  it("offers shipping for R 60 or free collection at our offices, and is no longer collect-only", () => {
    expect(PRINTED_FULFILMENT.replace(/\u00a0/g, " ")).toBe("At checkout, choose shipping in South Africa for R 60, or collect it free from our offices at the base in Potchefstroom.");
    expect(PRINTED_FULFILMENT).not.toMatch(/collect-only|Toro/);
  });

  it("names the collection place one way: our offices at the base in Potchefstroom", () => {
    expect(PRINTED_COLLECT_PLACE).toBe("our offices at the base in Potchefstroom");
    expect(PRINTED_FULFILMENT).toContain(PRINTED_COLLECT_PLACE);
  });

  it("other preorders keep their full date; non-preorders have none", () => {
    expect(preorderReadyLabel(hoodie)).toBe("1 February 2027");
    expect(preorderReadyLabel(tee)).toBeNull();
  });

  it("is a printed book, not merch", () => {
    expect(productKindLabel(printed)).toBe("Printed book");
    expect(productKindLabel(tee)).toBe("Merch");
  });
});
