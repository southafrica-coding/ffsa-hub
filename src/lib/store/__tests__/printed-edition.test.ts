import { describe, expect, it } from "vitest";
import { priceCart } from "../cart";
import {
  digitalSlugForPrinted,
  isPrintedEditionSlug,
  preorderReadyLabel,
  printedEditionIssue,
  printedEditionSlugFor,
  PRINTED_EDITION_PRICE_CENTS,
  PRINTED_NOT_SHIPPED,
  productKindLabel,
} from "../printed-edition";
import { planSettlement } from "../settle";
import { catalogue, hoodie, IDS, review, tee } from "../testing/fixtures";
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
  preorder_ships_on: "2027-02-01",
  allow_collect: true,
  allow_delivery: false,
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
    expect(printedEditionIssue({ ...printed, ships: false })).toMatch(/collectable/);
    expect(printedEditionIssue({ ...printed, allow_collect: false })).toMatch(/collectable/);
    expect(printedEditionIssue({ ...printed, allow_code_packs: true })).toMatch(/code packs/);
    expect(printedEditionIssue({ ...printed, is_preorder: false })).toMatch(/February 2027/);
    expect(printedEditionIssue({ ...printed, preorder_ships_on: null })).toMatch(/February 2027/);
    expect(printedEditionIssue({ ...printed, preorder_ships_on: "2027-03-01" })).toMatch(/February 2027/);
    expect(printedEditionIssue({ ...printed, preorder_ships_on: "2026-02-01" })).toMatch(/February 2027/);
  });

  it("ignores every other product", () => {
    expect(printedEditionIssue(tee)).toBeNull();
    expect(printedEditionIssue(review, 1)).toBeNull();
  });
});

describe("printed Year-End Review: checkout pricing", () => {
  it("charges exactly 32000 cents, collected at the base, as a physical preorder", () => {
    const r = priceCart({ lines: [line], fulfilment: "collect" }, cat(printed));
    expect(r.ok && r.cart).toMatchObject({ subtotalCents: 32000, totalCents: 32000, deliveryCents: 0, fulfilment: "collect", needsShipping: true, fulfilmentOptions: ["collect"] });
  });

  it("is collect-only: delivery is refused even when a fee is set", () => {
    const r = priceCart({ lines: [line], fulfilment: "delivery", deliveryFeeCents: 6500 }, cat(printed));
    expect(r).toMatchObject({ ok: false, code: "delivery_unavailable" });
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
});

describe("printed Year-End Review: words", () => {
  it("says February 2027 and that copies can't be shipped until then", () => {
    expect(PRINTED_NOT_SHIPPED).toBe("Printed copies can't be shipped until February 2027.");
    expect(preorderReadyLabel(printed)).toBe("February 2027");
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
