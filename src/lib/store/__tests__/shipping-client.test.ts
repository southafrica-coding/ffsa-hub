import { describe, expect, it, vi } from "vitest";
import { formatZar } from "../money";
import {
  ADMIN_SHIPPING_FEE_URL,
  SA_PROVINCES,
  SHIPPING_FEE_URL,
  adminShippingErrorMessage,
  buildShippingPayload,
  checkoutShippingError,
  emptyAddress,
  feeToInput,
  fetchShippingFee,
  firstErrorField,
  formatShippingFee,
  isPlausiblePhone,
  loadAdminShippingFee,
  normalisePhone,
  parseFeeInput,
  saveAdminShippingFee,
  validateShipping,
} from "../shipping-client";

const good = { line1: "12 Church Street", line2: "", city: "Potchefstroom", province: "North West" as const, postal_code: "2531" };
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
    expect(validateShipping({ choice: "pickup", address: emptyAddress(), phone: "" })).toEqual({});
  });

  it("flags every missing field when shipping, in DOM order", () => {
    const errors = validateShipping({ choice: "ship", address: emptyAddress(), phone: "" });
    expect(Object.keys(errors)).toEqual(["line1", "city", "province", "postal_code", "phone"]);
    expect(firstErrorField(errors)).toBe("line1");
  });

  it("passes a complete address and phone; line2 stays optional", () => {
    expect(validateShipping({ choice: "ship", address: good, phone: "082 123 4567" })).toEqual({});
  });

  it("wants exactly 4 digits for the postal code", () => {
    for (const bad of ["253", "25311", "25a1", ""]) {
      expect(validateShipping({ choice: "ship", address: { ...good, postal_code: bad }, phone: "0821234567" }).postal_code).toBeTruthy();
    }
  });

  it("rejects a province that isn't one of the nine", () => {
    expect(validateShipping({ choice: "ship", address: { ...good, province: "Narnia" as never }, phone: "0821234567" }).province).toBeTruthy();
  });

  it("separates a missing phone from a bad one", () => {
    const missing = validateShipping({ choice: "ship", address: good, phone: "  " }).phone;
    const bad = validateShipping({ choice: "ship", address: good, phone: "12345" }).phone;
    expect(missing).toBeTruthy();
    expect(bad).toBeTruthy();
    expect(bad).not.toBe(missing);
  });

  it("treats whitespace-only text as empty", () => {
    expect(validateShipping({ choice: "ship", address: { ...good, line1: "   ", city: " " }, phone: "0821234567" })).toMatchObject({ line1: expect.any(String), city: expect.any(String) });
  });
});

describe("phone", () => {
  it("normalises spaces, dashes and brackets", () => {
    expect(normalisePhone(" 082 123-4567 ")).toBe("0821234567");
    expect(normalisePhone("+27 (82) 123 4567")).toBe("+27821234567");
  });
  it("accepts SA and international numbers, rejects short or lettered ones", () => {
    expect(isPlausiblePhone("0821234567")).toBe(true);
    expect(isPlausiblePhone("+27821234567")).toBe(true);
    expect(isPlausiblePhone("0821234")).toBe(false);
    expect(isPlausiblePhone("call me")).toBe(false);
  });
});

describe("buildShippingPayload", () => {
  it("keeps the legacy fulfilment value for pickup and sends no address", () => {
    expect(buildShippingPayload({ choice: "pickup", address: good, phone: "0821234567", legacyFulfilment: "collect" })).toEqual({ fulfilment: "collect" });
    expect(buildShippingPayload({ choice: "pickup", address: good, phone: "", legacyFulfilment: "none" })).toEqual({ fulfilment: "none" });
  });

  it("sends the trimmed address and a normalised phone for ship", () => {
    const out = buildShippingPayload({
      choice: "ship",
      address: { ...good, line1: "  12 Church Street ", line2: " ", postal_code: " 2531 " },
      phone: "082 123 4567",
      legacyFulfilment: "collect",
    });
    expect(out).toEqual({
      fulfilment: "ship",
      shipping_address: { line1: "12 Church Street", line2: null, city: "Potchefstroom", province: "North West", postal_code: "2531" },
      phone: "0821234567",
    });
  });
});

describe("fee formatting and parsing", () => {
  it("shows rand like the rest of the Store, and Free for 0", () => {
    expect(formatShippingFee(9500)).toBe(formatZar(9500));
    expect(formatShippingFee(8950)).toBe(formatZar(8950));
    expect(formatShippingFee(9500).replace(/\s/g, " ")).toBe("R 95");
    expect(formatShippingFee(0)).toBe("Free");
  });
  it("parses rand input into cents", () => {
    expect(parseFeeInput("85")).toEqual({ ok: true, cents: 8500 });
    expect(parseFeeInput("R 85,50")).toEqual({ ok: true, cents: 8550 });
    expect(parseFeeInput("0")).toEqual({ ok: true, cents: 0 });
  });
  it("refuses blanks, junk, negatives and typo-sized fees", () => {
    for (const bad of ["", "abc", "-5", "85.555", "5001"]) expect(parseFeeInput(bad).ok).toBe(false);
  });
  it("writes cents back as input text", () => {
    expect(feeToInput(8500)).toBe("85");
    expect(feeToInput(8550)).toBe("85.50");
    expect(feeToInput(0)).toBe("0");
  });
});

describe("fetchShippingFee", () => {
  it("reads fee_cents", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { fee_cents: 9500 }));
    expect(await fetchShippingFee(f as never)).toBe(9500);
    expect(f.mock.calls[0][0]).toBe(SHIPPING_FEE_URL);
  });
  it("is null (collect only) for off, errors, junk and network failure", async () => {
    expect(await fetchShippingFee(vi.fn().mockResolvedValue(json(200, { fee_cents: null })) as never)).toBeNull();
    expect(await fetchShippingFee(vi.fn().mockResolvedValue(json(500, { error: "boom" })) as never)).toBeNull();
    expect(await fetchShippingFee(vi.fn().mockResolvedValue(json(200, { fee_cents: "95" })) as never)).toBeNull();
    expect(await fetchShippingFee(vi.fn().mockResolvedValue(json(200, { fee_cents: -1 })) as never)).toBeNull();
    expect(await fetchShippingFee(vi.fn().mockRejectedValue(new Error("offline")) as never)).toBeNull();
  });
});

describe("admin fee", () => {
  it("loads the stored fee", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { fee_cents: 8500 }));
    expect(await loadAdminShippingFee(f as never)).toEqual({ ok: true, feeCents: 8500 });
    expect(f.mock.calls[0][0]).toBe(ADMIN_SHIPPING_FEE_URL);
  });
  it("loads 'not set' as null", async () => {
    expect(await loadAdminShippingFee(vi.fn().mockResolvedValue(json(200, { fee_cents: null })) as never)).toEqual({ ok: true, feeCents: null });
  });
  it("saves and trusts the stored value the server echoes", async () => {
    const f = vi.fn().mockResolvedValue(json(200, { fee_cents: 9000 }));
    expect(await saveAdminShippingFee(9000, f as never)).toEqual({ ok: true, feeCents: 9000 });
    const init = f.mock.calls[0][1];
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ fee_cents: 9000 });
  });
  it("maps failures by status and code, never by the server's text", async () => {
    const secret = "pg: relation store_settings does not exist";
    const cases: Array<[number, unknown]> = [
      [401, { error: secret }],
      [403, { error: secret }],
      [400, { error: secret, code: "invalid_fee" }],
      [429, { error: secret }],
      [500, { error: secret }],
    ];
    for (const [status, body] of cases) {
      const r = await saveAdminShippingFee(100, vi.fn().mockResolvedValue(json(status, body)) as never);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).not.toContain("store_settings");
    }
    expect(adminShippingErrorMessage(403, null)).toMatch(/view this but not change/);
    expect(adminShippingErrorMessage(500, null)).toMatch(/couldn't save/);
  });
  it("says offline when the request throws", async () => {
    const r = await saveAdminShippingFee(100, vi.fn().mockRejectedValue(new Error("x")) as never);
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/offline/) });
  });
});

describe("checkoutShippingError", () => {
  it("maps known codes to a message and the field to focus", () => {
    expect(checkoutShippingError(400, { code: "postal_code_invalid", error: "leaky" })).toMatchObject({ field: "postal_code" });
    expect(checkoutShippingError(400, { code: "phone_required" })).toMatchObject({ field: "phone" });
    expect(checkoutShippingError(409, { code: "shipping_unavailable" }).field).toBeUndefined();
  });
  it("gives the generic line for unknown codes and never echoes the server text", () => {
    const out = checkoutShippingError(500, { error: "duplicate key value violates", code: "weird" });
    expect(out.message).not.toContain("duplicate");
    expect(out.field).toBeUndefined();
    expect(checkoutShippingError(429, {}).message).toMatch(/Too many/);
  });
});
