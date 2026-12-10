import { describe, expect, it, vi } from "vitest";
import { formatZar } from "../money";
import {
  ADMIN_SHIPPING_FEE_URL,
  SA_PROVINCES,
  SHIPPING_FEE_URL,
  adminShippingErrorMessage,
  buildShippingPayload,
  buyerPhoneForCheckout,
  checkoutShippingError,
  deliveryUiFromQuote,
  emptyAddress,
  feeToInput,
  fetchPublicShipping,
  firstErrorField,
  formatShippingFee,
  loadAdminShippingFee,
  mapServerField,
  normaliseSaPhone,
  parseFeeInput,
  parsePublicShipping,
  saveAdminShippingFee,
  validateShipping,
  wireFulfilment,
} from "../shipping-client";

const good = { line1: "12 Church Street", line2: "", suburb: "", city: "Potchefstroom", province: "North West", postal_code: "2531" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("provinces", () => {
  it("lists the nine provinces", () => {
    expect(SA_PROVINCES).toHaveLength(9);
    expect(SA_PROVINCES).toContain("KwaZulu-Natal");
    expect(SA_PROVINCES).toContain("North West");
  });
});

describe("validateShipping", () => {
  it("asks for nothing when collecting", () => {
    expect(validateShipping({ choice: "collect", address: emptyAddress(), phone: "" })).toEqual({});
    expect(validateShipping({ choice: "none", address: emptyAddress(), phone: "" })).toEqual({});
  });

  it("flags every missing field when shipping, in DOM order", () => {
    const errors = validateShipping({ choice: "delivery", address: emptyAddress(), phone: "" });
    expect(Object.keys(errors)).toEqual(["line1", "city", "province", "postal_code", "phone"]);
    expect(firstErrorField(errors)).toBe("line1");
  });

  it("passes a complete address and phone; line2 and suburb stay optional", () => {
    expect(validateShipping({ choice: "delivery", address: { ...good, suburb: "Grimbeek Park" }, phone: "082 123 4567" })).toEqual({});
    expect(validateShipping({ choice: "delivery", address: good, phone: "+27 82 123 4567" })).toEqual({});
  });

  it("wants exactly 4 digits for the postal code", () => {
    for (const bad of ["253", "25311", "25a1", ""]) {
      expect(validateShipping({ choice: "delivery", address: { ...good, postal_code: bad }, phone: "0821234567" }).postal_code).toBeTruthy();
    }
  });

  it("rejects a province that isn't one of the nine", () => {
    expect(validateShipping({ choice: "delivery", address: { ...good, province: "Narnia" }, phone: "0821234567" }).province).toBeTruthy();
  });

  it("uses the provinces list from the public shipping response when given", () => {
    expect(validateShipping({ choice: "delivery", address: good, phone: "0821234567", provinces: ["Gauteng"] }).province).toBeTruthy();
    expect(validateShipping({ choice: "delivery", address: good, phone: "0821234567", provinces: ["North West"] })).toEqual({});
  });

  it("separates a missing phone from a bad one, including non-SA numbers", () => {
    const missing = validateShipping({ choice: "delivery", address: good, phone: "  " }).phone;
    const bad = validateShipping({ choice: "delivery", address: good, phone: "12345" }).phone;
    const foreign = validateShipping({ choice: "delivery", address: good, phone: "+1 555 123 4567" }).phone;
    expect(missing).toBeTruthy();
    expect(bad).toBeTruthy();
    expect(foreign).toBe(bad);
    expect(bad).not.toBe(missing);
  });

  it("treats whitespace-only text as empty and flags over-long fields", () => {
    expect(validateShipping({ choice: "delivery", address: { ...good, line1: "   ", city: " " }, phone: "0821234567" })).toMatchObject({ line1: expect.any(String), city: expect.any(String) });
    expect(validateShipping({ choice: "delivery", address: { ...good, line2: "x".repeat(121) }, phone: "0821234567" }).line2).toBeTruthy();
    expect(validateShipping({ choice: "delivery", address: { ...good, suburb: "x".repeat(81) }, phone: "0821234567" }).suburb).toBeTruthy();
  });
});

describe("SA phone numbers", () => {
  it("normalises 082, +27, 27, 0027 and +27 (0) to +27XXXXXXXXX", () => {
    for (const ok of ["0821234567", "082 123 4567", "(082) 123-4567", "+27821234567", "+27 82 123 4567", "27821234567", "0027821234567", "+27 (0)82 123 4567", "0187654321"]) {
      expect(normaliseSaPhone(ok), ok).toMatch(/^\+27[1-8]\d{8}$/);
    }
    expect(normaliseSaPhone("082 123 4567")).toBe("+27821234567");
    expect(normaliseSaPhone("+27 82 123 4567")).toBe("+27821234567");
    expect(normaliseSaPhone("+27 (0)82 123 4567")).toBe("+27821234567");
    expect(normaliseSaPhone("0027821234567")).toBe("+27821234567");
  });

  it("rejects short, long, lettered, and non-SA numbers, and 0/9 prefixes", () => {
    for (const bad of ["", "12345", "082123456", "08212345678", "+1 555 123 4567", "+27 92 123 4567", "+27 02 123 4567", "abc", "082-123-45ab", "+44 7911 123456", null, 123]) {
      expect(normaliseSaPhone(bad), String(bad)).toBeNull();
    }
  });
});

describe("buildShippingPayload", () => {
  it("sends collect or none with no address", () => {
    expect(buildShippingPayload({ choice: "collect", address: good })).toEqual({ fulfilment: "collect" });
    expect(buildShippingPayload({ choice: "none", address: good })).toEqual({ fulfilment: "none" });
  });

  it("sends delivery_address without empty optionals or a country, and puts the phone on the buyer", () => {
    const out = buildShippingPayload({
      choice: "delivery",
      address: { ...good, line1: "  12 Church Street ", line2: " ", suburb: "  Grimbeek Park ", postal_code: " 2531 " },
    });
    expect(out).toEqual({
      fulfilment: "delivery",
      delivery_address: { line1: "12 Church Street", suburb: "Grimbeek Park", city: "Potchefstroom", province: "North West", postal_code: "2531" },
    });
    expect(out).not.toHaveProperty("phone");
    expect(out.delivery_address).not.toHaveProperty("country");
    expect(out.delivery_address).not.toHaveProperty("line2");
    expect(buyerPhoneForCheckout("delivery", "082 123 4567")).toBe("+27821234567");
    expect(buyerPhoneForCheckout("collect", "082 123 4567")).toBe("082 123 4567");
    expect(buyerPhoneForCheckout("collect", "  ")).toBeNull();
  });
});

describe("wireFulfilment and delivery UI", () => {
  it("sends none when the quote offers no options, collect when only collect, delivery when chosen and offered", () => {
    expect(wireFulfilment([], "delivery")).toBe("none");
    expect(wireFulfilment(["collect"], "delivery")).toBe("collect");
    expect(wireFulfilment(["collect", "delivery"], "collect")).toBe("collect");
    expect(wireFulfilment(["collect", "delivery"], "delivery")).toBe("delivery");
  });
  it("picks the delivery UI from fulfilmentOptions", () => {
    expect(deliveryUiFromQuote({ fulfilmentOptions: [] })).toBe("none");
    expect(deliveryUiFromQuote({ fulfilmentOptions: ["collect"] })).toBe("collect-only");
    expect(deliveryUiFromQuote({ fulfilmentOptions: ["collect", "delivery"] })).toBe("choice");
    expect(deliveryUiFromQuote({ needsShipping: true })).toBe("collect-only");
    expect(deliveryUiFromQuote({ needsShipping: false })).toBe("none");
  });
  it("hides the shipping card when the public fee is unset or delivery is off, or when delivery was refused", () => {
    const both = { fulfilmentOptions: ["collect", "delivery"] as const };
    expect(deliveryUiFromQuote(both, { feeCents: null, deliveryEnabled: false })).toBe("collect-only");
    expect(deliveryUiFromQuote(both, { feeCents: 8500, deliveryEnabled: false })).toBe("collect-only");
    expect(deliveryUiFromQuote(both, { feeCents: null, deliveryEnabled: true })).toBe("collect-only");
    expect(deliveryUiFromQuote(both, { feeCents: 8500, deliveryEnabled: true })).toBe("choice");
    expect(deliveryUiFromQuote(both, { feeCents: 8500, deliveryEnabled: true }, true)).toBe("collect-only");
    expect(deliveryUiFromQuote({ fulfilmentOptions: [] }, { feeCents: null, deliveryEnabled: false })).toBe("none");
  });
  it("trusts a quote that priced delivery itself (the printed book's own R 60), but never over a refusal", () => {
    const priced = { fulfilmentOptions: ["collect", "delivery"] as const, deliveryFeeCents: 6000 };
    expect(deliveryUiFromQuote(priced, { feeCents: null, deliveryEnabled: false })).toBe("choice");
    expect(deliveryUiFromQuote(priced, { feeCents: null, deliveryEnabled: false }, true)).toBe("collect-only");
    expect(deliveryUiFromQuote({ fulfilmentOptions: ["collect"], deliveryFeeCents: null }, { feeCents: null, deliveryEnabled: false })).toBe("collect-only");
    expect(deliveryUiFromQuote({ fulfilmentOptions: ["collect", "delivery"], deliveryFeeCents: null }, { feeCents: null, deliveryEnabled: false })).toBe("collect-only");
  });
});

describe("fee formatting and parsing", () => {
  it("shows rand like the rest of the Store, and Free for 0", () => {
    expect(formatShippingFee(9500)).toBe(formatZar(9500));
    expect(formatShippingFee(8950)).toBe(formatZar(8950));
    expect(formatShippingFee(9500).replace(/\s/g, " ")).toBe("R 95");
    expect(formatShippingFee(0)).toBe("Free");
  });
  it("parses rand input into cents, up to R10 000", () => {
    expect(parseFeeInput("85")).toEqual({ ok: true, cents: 8500 });
    expect(parseFeeInput("R 85,50")).toEqual({ ok: true, cents: 8550 });
    expect(parseFeeInput("0")).toEqual({ ok: true, cents: 0 });
    expect(parseFeeInput("10000")).toEqual({ ok: true, cents: 1_000_000 });
  });
  it("refuses blanks, junk, negatives and typo-sized fees", () => {
    for (const bad of ["", "abc", "-5", "85.555", "10001"]) expect(parseFeeInput(bad).ok).toBe(false);
  });
  it("writes cents back as input text", () => {
    expect(feeToInput(8500)).toBe("85");
    expect(feeToInput(8550)).toBe("85.50");
    expect(feeToInput(0)).toBe("0");
  });
});

describe("fetchPublicShipping", () => {
  const okBody = { country: "ZA", provinces: [...SA_PROVINCES], feeCents: 9500, deliveryEnabled: true };
  it("reads feeCents, provinces and deliveryEnabled", async () => {
    const f = vi.fn().mockResolvedValue(json(200, okBody));
    expect(await fetchPublicShipping(f as never)).toEqual(okBody);
    expect(f.mock.calls[0][0]).toBe(SHIPPING_FEE_URL);
  });
  it("is null for errors, junk and network failure", async () => {
    expect(await fetchPublicShipping(vi.fn().mockResolvedValue(json(500, { error: "boom", code: "db_error" })) as never)).toBeNull();
    expect(await fetchPublicShipping(vi.fn().mockResolvedValue(json(200, { fee_cents: 95 })) as never)).toBeNull();
    expect(await fetchPublicShipping(vi.fn().mockRejectedValue(new Error("offline")) as never)).toBeNull();
  });
  it("falls back to the nine provinces if the list is missing", () => {
    const parsed = parsePublicShipping({ feeCents: 0, deliveryEnabled: false });
    expect(parsed?.provinces).toEqual([...SA_PROVINCES]);
  });
  it("accepts a null fee and deliveryEnabled false", () => {
    expect(parsePublicShipping({ country: "ZA", provinces: [...SA_PROVINCES], feeCents: null, deliveryEnabled: false })).toEqual({
      country: "ZA",
      provinces: [...SA_PROVINCES],
      feeCents: null,
      deliveryEnabled: false,
    });
  });
});

describe("admin fee", () => {
  it("loads feeCents", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { feeCents: 8500 }));
    expect(await loadAdminShippingFee(f as never)).toEqual({ ok: true, feeCents: 8500 });
    expect(f.mock.calls[0][0]).toBe(ADMIN_SHIPPING_FEE_URL);
  });
  it("loads a null fee as unset", async () => {
    expect(await loadAdminShippingFee(vi.fn().mockResolvedValue(json(200, { feeCents: null })) as never)).toEqual({ ok: true, feeCents: null });
  });
  it("saves with PATCH { feeCents } only and trusts the echoed value", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { success: true, feeCents: 9000 }));
    expect(await saveAdminShippingFee(9000, f as never)).toEqual({ ok: true, feeCents: 9000 });
    const init = f.mock.calls[0][1];
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ feeCents: 9000 });
  });
  it("maps failures by status and code, never by the server's text", async () => {
    const secret = "pg: relation store_settings does not exist";
    const cases: Array<[number, unknown, string]> = [
      [401, { error: secret }, "signed out"],
      [403, { error: secret }, "not change"],
      [400, { error: secret, code: "invalid_fee", field: "feeCents" }, "isn't valid"],
      [503, { error: secret, code: "store_settings_unavailable" }, "aren't available yet"],
      [500, { error: secret, code: "db_error" }, "Try again"],
    ];
    for (const [status, body, hint] of cases) {
      const r = await saveAdminShippingFee(100, vi.fn().mockResolvedValue(json(status, body)) as never);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).not.toContain("store_settings does not");
        expect(r.message).toMatch(new RegExp(hint, "i"));
      }
    }
    const unav = await saveAdminShippingFee(100, vi.fn().mockResolvedValue(json(503, { error: secret, code: "store_settings_unavailable" })) as never);
    expect(unav).toMatchObject({ ok: false, unavailable: true, message: "Shipping settings aren't available yet" });
    const loaded = await loadAdminShippingFee(vi.fn().mockResolvedValue(json(503, { code: "store_settings_unavailable", error: secret })) as never);
    expect(loaded).toMatchObject({ ok: false, unavailable: true, message: "Shipping settings aren't available yet" });
    expect(adminShippingErrorMessage(503, "store_settings_unavailable")).toMatch(/aren't available yet/);
  });
  it("says offline when the request throws", async () => {
    const r = await saveAdminShippingFee(100, vi.fn().mockRejectedValue(new Error("x")) as never);
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/offline/) });
  });
});

describe("checkoutShippingError", () => {
  it("maps known codes onto a message and the form field, never echoing server text", () => {
    expect(checkoutShippingError(400, { code: "invalid_postal_code", field: "delivery_address.postal_code", error: "leaky" })).toEqual({
      message: expect.stringMatching(/4 digits/),
      field: "postal_code",
    });
    expect(mapServerField("delivery_address.line1")).toBe("line1");
    expect(mapServerField("delivery_address")).toBe("line1");
    expect(mapServerField("buyer.phone")).toBe("phone");
    expect(mapServerField("fulfilment")).toBe("fulfilment");
    expect(checkoutShippingError(400, { code: "phone_required", field: "buyer.phone" })).toMatchObject({ field: "phone" });
    expect(checkoutShippingError(400, { code: "delivery_unavailable", field: "fulfilment", error: "secret" })).toMatchObject({ field: "fulfilment", code: "delivery_unavailable" });
    expect(checkoutShippingError(400, { code: "invalid_country", field: "delivery_address.country" })).toMatchObject({ field: "country" });
    expect(checkoutShippingError(400, { code: "address_required", field: "delivery_address", error: "leaky" })?.message).not.toContain("leaky");
    expect(checkoutShippingError(500, { code: "db_error", error: "duplicate key" })?.message).not.toContain("duplicate");
  });
  it("returns null for a legacy 409 with no code so the caller keeps existing handling", () => {
    expect(checkoutShippingError(409, { error: "We don't deliver right now" })).toBeNull();
  });
  it("gives the generic line for an unknown code and never echoes the server text", () => {
    const out = checkoutShippingError(500, { error: "duplicate key value violates", code: "weird" });
    expect(out?.message).not.toContain("duplicate");
    expect(checkoutShippingError(429, {})?.message).toMatch(/Too many/);
  });
});
