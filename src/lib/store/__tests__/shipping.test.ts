import { describe, expect, it } from "vitest";
import { priceCart } from "../cart";
import { orderConfirmationEmail, eftInstructionsEmail, mediaNoticeEmail, addressLines } from "../emails";
import { isPostalCode, normaliseProvince, normaliseSaPhone, SA_PROVINCES, validateDeliveryDetails } from "../shipping";
import { isStoreSettingsUnavailable } from "@/services/store";
import { catalogue, IDS } from "../testing/fixtures";
import type { StoreOrder, StoreOrderItem } from "../types";

const line = (productId: string, extra: Record<string, unknown> = {}) => ({ productId, quantity: 1, purpose: "self" as const, ...extra });
const addr = { line1: "1 Example Street", city: "Potchefstroom", province: "North West", postal_code: "2531" };
const PHONE = "082 123 4567";

describe("provinces", () => {
  it("are the nine, and match forgivingly onto the canonical name", () => {
    expect(SA_PROVINCES).toHaveLength(9);
    expect(normaliseProvince("north west")).toBe("North West");
    expect(normaliseProvince("NorthWest")).toBe("North West");
    expect(normaliseProvince("kwazulu natal")).toBe("KwaZulu-Natal");
    expect(normaliseProvince(" Western  Cape ")).toBe("Western Cape");
    for (const p of SA_PROVINCES) expect(normaliseProvince(p)).toBe(p);
    expect(normaliseProvince("Gauteng Province")).toBeNull();
    expect(normaliseProvince("KZN")).toBeNull();
    expect(normaliseProvince("Texas")).toBeNull();
    expect(normaliseProvince(7)).toBeNull();
  });
});

describe("SA phone numbers", () => {
  it("normalise to +27 and 9 digits", () => {
    for (const ok of ["0821234567", "082 123 4567", "(082) 123-4567", "+27821234567", "+27 82 123 4567", "27821234567", "0027821234567", "+27 (0)82 123 4567", "0187654321"]) {
      expect(normaliseSaPhone(ok), ok).toMatch(/^\+27[1-8]\d{8}$/);
    }
    expect(normaliseSaPhone("082 123 4567")).toBe("+27821234567");
    expect(normaliseSaPhone("+27 82 123 4567")).toBe("+27821234567");
  });
  it("refuses anything else", () => {
    for (const bad of ["", "12345", "082123456", "08212345678", "+1 555 123 4567", "+27 92 123 4567", "+27 02 123 4567", "abc", "082-123-45ab", "+44 7911 123456", null, 123]) {
      expect(normaliseSaPhone(bad), String(bad)).toBeNull();
    }
  });
  it("postal codes are exactly 4 digits", () => {
    expect(isPostalCode("2531")).toBe(true);
    expect(isPostalCode(" 0001 ")).toBe(true);
    for (const bad of ["253", "25311", "25a1", "", 2531, null]) expect(isPostalCode(bad)).toBe(false);
  });
});

describe("validateDeliveryDetails", () => {
  const ok = (a: unknown = addr, phone: unknown = PHONE) => validateDeliveryDetails({ address: a, phone });
  const fail = (a: unknown, ...rest: unknown[]) => {
    const r = validateDeliveryDetails({ address: a, phone: rest.length ? rest[0] : PHONE });
    expect(r.ok).toBe(false);
    return r as Extract<typeof r, { ok: false }>;
  };

  it("accepts a full address, normalising province and phone; line2 and suburb are optional; country is always stored as ZA", () => {
    expect(ok({ ...addr, province: "northwest", line2: " Unit 2 ", suburb: "Die Bult" })).toEqual({
      ok: true,
      phone: "+27821234567",
      address: { line1: "1 Example Street", line2: "Unit 2", suburb: "Die Bult", city: "Potchefstroom", province: "North West", postal_code: "2531", country: "ZA" },
    });
    const minimal = ok();
    expect(minimal.ok && minimal.address).toEqual({ ...addr, country: "ZA" });
    // Country is not a buyer field: omitted, null, blank, or exactly "ZA" are fine.
    for (const c of ["ZA", undefined, null, ""]) expect(ok({ ...addr, country: c }).ok).toBe(true);
    expect(ok({ ...addr, country: "ZA" }).ok && (ok({ ...addr, country: "ZA" }) as { address: { country: string } }).address.country).toBe("ZA");
  });

  it("refuses a country key that isn't exactly ZA", () => {
    for (const c of ["za", "ZAF", "South Africa", "US", "Namibia", "NA", 27]) {
      expect(fail({ ...addr, country: c }), String(c)).toMatchObject({ code: "invalid_country", field: "delivery_address.country" });
    }
  });

  it("address_required names the missing field", () => {
    expect(fail(undefined)).toMatchObject({ code: "address_required", field: "delivery_address" });
    expect(fail(null)).toMatchObject({ code: "address_required", field: "delivery_address" });
    for (const f of ["line1", "city", "province", "postal_code"]) {
      expect(fail({ ...addr, [f]: undefined }), f).toMatchObject({ code: "address_required", field: `delivery_address.${f}` });
      expect(fail({ ...addr, [f]: "   " }), `${f} blank`).toMatchObject({ code: "address_required", field: `delivery_address.${f}` });
    }
  });

  it("invalid_province, invalid_postal_code, invalid_address", () => {
    expect(fail({ ...addr, province: "Texas" })).toMatchObject({ code: "invalid_province", field: "delivery_address.province" });
    for (const p of ["253", "25311", "abcd", "25 31"]) expect(fail({ ...addr, postal_code: p })).toMatchObject({ code: "invalid_postal_code", field: "delivery_address.postal_code" });
    expect(fail({ ...addr, postal_code: 2531 })).toMatchObject({ code: "invalid_postal_code" });
    expect(fail("1 Example Street")).toMatchObject({ code: "invalid_address", field: "delivery_address" });
    expect(fail([addr])).toMatchObject({ code: "invalid_address" });
    expect(fail({ ...addr, line1: "x".repeat(121) })).toMatchObject({ code: "invalid_address", field: "delivery_address.line1" });
    expect(fail({ ...addr, city: { a: 1 } })).toMatchObject({ code: "invalid_address", field: "delivery_address.city" });
  });

  it("phone_required / invalid_phone", () => {
    for (const p of [undefined, null, "", "   "]) expect(fail(addr, p)).toMatchObject({ code: "phone_required", field: "buyer.phone" });
    for (const p of ["12345", "+1 555 123 4567"]) expect(fail(addr, p)).toMatchObject({ code: "invalid_phone", field: "buyer.phone" });
  });

  it("strips control characters and collapses spaces", () => {
    const r = ok({ ...addr, line1: "1\tExample \n  Street" });
    expect(r.ok && r.address.line1).toBe("1 Example Street");
  });
});

describe("priceCart with delivery", () => {
  const deliverable = {
    ...catalogue,
    products: catalogue.products.map((p) => (p.ships ? { ...p, allow_delivery: true } : p)),
  };
  const tee = (extra: Record<string, unknown> = {}) => line(IDS.tee, { variantId: IDS.teeM, ...extra });

  it("adds the flat fee once, however many lines and units", () => {
    const one = priceCart({ lines: [tee()], fulfilment: "delivery", deliveryFeeCents: 6500 }, deliverable);
    expect(one.ok && one.cart).toMatchObject({ fulfilment: "delivery", subtotalCents: 25000, deliveryCents: 6500, totalCents: 31500, fulfilmentOptions: ["collect", "delivery"] });
    const many = priceCart({ lines: [tee({ quantity: 3 }), line(IDS.bundle), line(IDS.hoodie, { quantity: 4 })], fulfilment: "delivery", deliveryFeeCents: 6500 }, deliverable);
    expect(many.ok && many.cart).toMatchObject({ subtotalCents: 75000 + 35000 + 220000, deliveryCents: 6500, totalCents: 75000 + 35000 + 220000 + 6500 });
  });

  it("collect and none stay free whatever the fee is", () => {
    for (const f of ["collect", "none", undefined] as const) {
      const r = priceCart({ lines: [tee()], fulfilment: f, deliveryFeeCents: 6500 }, deliverable);
      expect(r.ok && r.cart).toMatchObject({ fulfilment: "collect", deliveryCents: 0, totalCents: 25000, fulfilmentOptions: ["collect", "delivery"] });
    }
  });

  it("digital lines ride along in a delivered cart; they add no second fee", () => {
    const r = priceCart({ lines: [line(IDS.review), tee()], fulfilment: "delivery", deliveryFeeCents: 6500 }, deliverable);
    expect(r.ok && r.cart).toMatchObject({ subtotalCents: 40000, deliveryCents: 6500, totalCents: 46500 });
  });

  it("is unavailable when ANY shipping line's product doesn't allow delivery", () => {
    const mixed = { ...deliverable, products: deliverable.products.map((p) => (p.id === IDS.bundle ? { ...p, allow_delivery: false } : p)) };
    const refused = { ok: false, code: "delivery_unavailable", field: "fulfilment", error: expect.any(String) };
    expect(priceCart({ lines: [tee(), line(IDS.bundle)], fulfilment: "delivery", deliveryFeeCents: 6500 }, mixed)).toEqual(refused);
    const options = priceCart({ lines: [tee(), line(IDS.bundle)], deliveryFeeCents: 6500 }, mixed);
    expect(options.ok && options.cart.fulfilmentOptions).toEqual(["collect"]);
    // …but the deliverable line alone is fine.
    expect(priceCart({ lines: [tee()], fulfilment: "delivery", deliveryFeeCents: 6500 }, mixed).ok).toBe(true);
  });

  it("is unavailable for digital-only carts, and when no fee is set (null)", () => {
    expect(priceCart({ lines: [line(IDS.review)], fulfilment: "delivery", deliveryFeeCents: 6500 }, deliverable)).toMatchObject({ ok: false, code: "delivery_unavailable" });
    expect(priceCart({ lines: [tee()], fulfilment: "delivery", deliveryFeeCents: null }, deliverable)).toMatchObject({ ok: false, code: "delivery_unavailable" });
    expect(priceCart({ lines: [tee()], fulfilment: "delivery" }, deliverable)).toMatchObject({ ok: false, code: "delivery_unavailable" });
    expect(priceCart({ lines: [tee()], fulfilment: "delivery", deliveryFeeCents: -1 }, deliverable)).toMatchObject({ ok: false, code: "delivery_unavailable" });
  });

  it("a fee of R0 is a valid free-delivery setting", () => {
    const r = priceCart({ lines: [tee()], fulfilment: "delivery", deliveryFeeCents: 0 }, deliverable);
    expect(r.ok && r.cart).toMatchObject({ fulfilment: "delivery", deliveryCents: 0, totalCents: 25000 });
  });

  it("a gift or code pack never ships, so it doesn't count as a shipping line", () => {
    const r = priceCart({ lines: [tee(), line(IDS.review, { purpose: "code_pack", quantity: 3 })], fulfilment: "delivery", deliveryFeeCents: 1000 }, deliverable);
    expect(r.ok && r.cart.deliveryCents).toBe(1000);
  });
});

describe("emails carry the address and the fee", () => {
  const order: StoreOrder = {
    id: "o1", reference: "ST-7K3Q9P", buyer_email: "thandi@example.org", buyer_name: "Thandi Example", buyer_phone: "+27821234567", buyer_user_id: null,
    status: "paid", payment_method: "payfast", subtotal_cents: 25000, delivery_cents: 6500, discount_cents: 2500, coupon_id: "c1", total_cents: 29000,
    fulfilment_method: "delivery",
    delivery_address: { line1: "1 Test St", line2: "Unit <2>", suburb: "Die Bult", city: "Potchefstroom", province: "North West", postal_code: "2531", country: "ZA" },
    provider_payment_id: null, eft_proof_path: null, paid_at: "2026-11-27T14:40:00Z", created_at: "2026-11-27T14:30:00Z",
  };
  const items: StoreOrderItem[] = [{ id: "i", order_id: "o1", product_id: "p", variant_id: null, title: "Tee", variant_label: "M", quantity: 1, unit_price_cents: 25000, purpose: "self", gift_recipient_email: null, gift_message: null }];
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ");

  it("buyer confirmation: address (escaped), phone, delivery fee, and totals", () => {
    const m = orderConfirmationEmail(order, items, { library: "https://hub.test/l", orders: "https://hub.test/o" });
    const t = text(m.html);
    expect(m.html).toContain("Unit &lt;2&gt;");
    expect(m.html).not.toContain("Unit <2>");
    expect(t).toContain("1 Test St Unit <2> Die Bult Potchefstroom 2531 North West");
    expect(t).toContain("Phone: +27821234567");
    // The fee is in the totals (once), not repeated in the address block.
    expect(t).not.toContain("Delivery: R 65");
    expect(t).toMatch(/Subtotal R 250 Delivery R 65 Coupon discount .*R 25 Total R 290/);
    expect(t).not.toContain("Collect at base");
  });

  it("buyer confirmation: free delivery says so; pickup shows no delivery block", () => {
    const free = text(orderConfirmationEmail({ ...order, delivery_cents: 0, total_cents: 22500 }, items, { library: "x", orders: "y" }).html);
    expect(free).toMatch(/Delivery Free/);
    const pickup = text(orderConfirmationEmail({ ...order, fulfilment_method: "collect", delivery_cents: 0, delivery_address: null, discount_cents: 0, total_cents: 25000 }, items, { library: "x", orders: "y" }).html);
    expect(pickup).toContain("Collect at base");
    expect(pickup).not.toContain("Delivery");
  });

  it("media notice: address with suburb, the Delivery row and the total", () => {
    const t = text(mediaNoticeEmail(order, items, "https://hub.test/x").html);
    expect(t).toContain("Deliver to");
    expect(t).toContain("Die Bult");
    expect(t).toMatch(/Delivery R 65/);
    expect(t).toContain("+27821234567");
    expect(addressLines(order.delivery_address)).toEqual(["1 Test St", "Unit <2>", "Die Bult", "Potchefstroom 2531", "North West"]);
  });

  it("EFT instructions show how much of the amount is delivery", () => {
    const m = eftInstructionsEmail({ ...order, payment_method: "eft" }, { bank: "B", accountName: "A", accountNumber: "1", branchCode: "2" }, "https://hub.test/t");
    expect(text(m.html)).toMatch(/Amount R 290 Includes delivery R 65 Bank/);
    const pickup = eftInstructionsEmail({ ...order, payment_method: "eft", fulfilment_method: "collect", delivery_cents: 0 }, { bank: "B", accountName: "A", accountNumber: "1", branchCode: "2" }, "x");
    expect(text(pickup.html)).not.toContain("Includes delivery");
  });
});

describe("isStoreSettingsUnavailable", () => {
  it("recognises PostgREST PGRST205 and Postgres 42P01, and the usual messages", () => {
    expect(isStoreSettingsUnavailable({ code: "PGRST205", message: "Could not find the table 'public.store_settings' in the schema cache" })).toBe(true);
    expect(isStoreSettingsUnavailable({ code: "42P01", message: 'relation "public.store_settings" does not exist' })).toBe(true);
    expect(isStoreSettingsUnavailable({ message: "Could not find the table public.store_settings" })).toBe(true);
    expect(isStoreSettingsUnavailable({ message: 'relation "store_settings" does not exist' })).toBe(true);
    expect(isStoreSettingsUnavailable(null)).toBe(false);
    expect(isStoreSettingsUnavailable({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" })).toBe(false);
    expect(isStoreSettingsUnavailable({ code: "42501", message: "permission denied" })).toBe(false);
  });
});
