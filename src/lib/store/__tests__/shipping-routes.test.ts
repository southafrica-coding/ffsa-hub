import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { payfastProvider } from "@/lib/payments/payfast";
import { createMemoryDb, storeRpcs, storeTriggers, type MemoryDb } from "../testing/memory-db";
import { catalogue, IDS } from "../testing/fixtures";
import { storeStripeClient } from "../stripe";
import { resetStoreSettingsUnavailableLog } from "@/services/store";

vi.mock("server-only", () => ({}));

// Same harness as routes.test.ts / coupons-routes.test.ts: one in-memory
// database per test behind both the request client and the service-role
// client. Made-up products, example.org emails and test numbers only.
let db: MemoryDb;
let who: { id: string; email: string; email_confirmed_at?: string | null } | null = null;
let grants: string[] = [];

function requestClient() {
  const c = db.client;
  return {
    from: c.from,
    rpc: async (name: string, args: Record<string, unknown>) =>
      name === "has_permission" ? { data: !!who && grants.includes(String(args.required_permission)), error: null } : c.rpc(name, args),
    auth: { getUser: async () => ({ data: { user: who }, error: null }) },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => requestClient() }));
vi.mock("@/lib/store/db", () => ({ storeAdminClient: () => db.client }));
const sendTransactional = vi.hoisted(() => vi.fn(async (email: Record<string, unknown>) => ({ ok: true as const, to: email.to })));
vi.mock("@/lib/email/send-transactional", () => ({ sendTransactional }));
const limiterRef = vi.hoisted(() => ({ current: null as null | { reset: () => void } }));
vi.mock("@/lib/rate-limit", async (orig) => {
  const real = await orig<typeof import("@/lib/rate-limit")>();
  let limiter = new real.InMemoryRateLimiter();
  limiterRef.current = { reset: () => (limiter = new real.InMemoryRateLimiter()) };
  return { ...real, getRateLimiter: () => limiter };
});

const STAFF = { id: "staff-1", email: "media@example.org" };
const BUYER = { id: "buyer-1", email: "buyer@example.org", email_confirmed_at: "2026-01-01T00:00:00Z" };
const FEE = 6500;
const COUPON_BASE = { description: null, amount_off_cents: null, percent_off: null, product_id: null, max_uses: null, used_count: 0, expires_at: null, active: true, created_at: "2026-11-01T00:00:00Z" };
const COUPONS = [
  { ...COUPON_BASE, id: "c-20", code: "WELCOME20", percent_off: 20 },
  { ...COUPON_BASE, id: "c-free", code: "FREEGIFT", percent_off: 100 },
];

/** Products can allow delivery; the flat fee lives on store_settings, not on the product. */
function seed(opts: { fee?: number | null; allowDelivery?: boolean; missingSettings?: boolean } = {}) {
  const fee = opts.fee === undefined ? FEE : opts.fee;
  const tables: Record<string, Array<Record<string, unknown>>> = {
    users: [{ id: STAFF.id, is_active: true }],
    user_roles: [{ user_id: STAFF.id, roles: { name: "staff" } }],
    store_products: catalogue.products.map((p) => (p.ships ? { ...p, allow_delivery: opts.allowDelivery ?? true } : p)),
    store_variants: catalogue.variants,
    store_coupons: COUPONS,
  };
  if (!opts.missingSettings && fee != null) {
    tables.store_settings = [{ id: true, shipping_fee_cents: fee, updated_by: null, updated_at: "2026-11-01T00:00:00Z" }];
  } else if (!opts.missingSettings) {
    tables.store_settings = [];
  }
  db = createMemoryDb(tables, {
    rpc: storeRpcs,
    triggers: storeTriggers,
    missingTables: opts.missingSettings ? ["store_settings"] : undefined,
    unique: { store_products: [["slug"]], store_coupons: [["code"]], store_coupon_redemptions: [["order_id"]], store_stripe_events: [["event_id"]], store_settings: [["id"]] },
  });
}

const json = (body: unknown, method = "POST") => new Request("https://hub.test/x", { method, headers: { "Content-Type": "application/json", "x-forwarded-for": "7.7.7.7" }, body: JSON.stringify(body) });

function payments() {
  vi.stubEnv("STORE_PAYMENTS_ENABLED", "1");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hub.test");
}
function sandbox() {
  payments();
  vi.stubEnv("PAYFAST_MERCHANT_ID", "10000100");
  vi.stubEnv("PAYFAST_MERCHANT_KEY", "46f0cd694581a");
  vi.stubEnv("PAYFAST_PASSPHRASE", "test-pass-phrase");
  vi.stubEnv("PAYFAST_MODE", "sandbox");
}
function stripeOn() {
  vi.stubEnv("STORE_STRIPE_ENABLED", "1");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_store_ship_fake");
  vi.stubEnv("STORE_STRIPE_WEBHOOK_SECRET", "whsec_store_ship_fake");
}
function eft() {
  vi.stubEnv("STORE_EFT_BANK", "Example Bank");
  vi.stubEnv("STORE_EFT_ACCOUNT_NAME", "Example Account");
  vi.stubEnv("STORE_EFT_ACCOUNT_NUMBER", "000000000");
  vi.stubEnv("STORE_EFT_BRANCH_CODE", "000000");
}

const TEE = { productId: IDS.tee, variantId: IDS.teeM, quantity: 2, purpose: "self" };
const REVIEW = { productId: IDS.review, quantity: 1, purpose: "self" };
const address = { line1: "1 Example Street", city: "Potchefstroom", province: "North West", postal_code: "2531" };
const order = (extra: Record<string, unknown> = {}) => ({
  lines: [TEE],
  buyer: { name: "Example Buyer", email: "buyer@example.org", phone: "082 123 4567" },
  fulfilment: "delivery",
  delivery_address: address,
  paymentMethod: "payfast",
  ...extra,
});
const checkout = async (body: unknown) => (await import("@/app/api/store/checkout/route")).POST(json(body));

beforeEach(() => {
  seed();
  who = null;
  grants = [];
  limiterRef.current?.reset();
  sendTransactional.mockClear();
  resetStoreSettingsUnavailableLog();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("checkout: delivery", () => {
  it("PayFast: the order and the amount sent include the flat fee, once; address and phone are stored normalised", async () => {
    sandbox();
    const res = await checkout(order());
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out.next).toContain(`amount=${((50000 + FEE) / 100).toFixed(2)}`);
    expect(db.table("store_orders")[0]).toMatchObject({
      status: "pending",
      fulfilment_method: "delivery",
      subtotal_cents: 50000,
      delivery_cents: FEE,
      total_cents: 50000 + FEE,
      buyer_phone: "+27821234567",
      delivery_address: { ...address, country: "ZA" },
    });
  });

  it("the client can never set the fee: any fee, total or cents it sends is ignored", async () => {
    sandbox();
    const res = await checkout(order({ deliveryCents: 1, delivery_cents: 1, feeCents: 1, totalCents: 1, total_cents: 1, deliveryFeeCents: 0, shippingFee: 0, lines: [{ ...TEE, unitPriceCents: 1 }] }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ delivery_cents: FEE, total_cents: 50000 + FEE });
  });

  it("the fee follows the setting: change it and the next order uses the new one", async () => {
    sandbox();
    seed({ fee: 9900 });
    await checkout(order());
    expect(db.table("store_orders")[0]).toMatchObject({ delivery_cents: 9900, total_cents: 50000 + 9900 });
  });

  it("Stripe: the session is created for the exact total including delivery", async () => {
    payments();
    stripeOn();
    const create = vi.spyOn(storeStripeClient().checkout.sessions, "create").mockResolvedValue({ id: "cs_test_ship_1", url: "https://checkout.stripe.com/c/pay/cs_test_ship_1" } as never);
    const res = await checkout(order({ paymentMethod: "stripe" }));
    expect(res.status).toBe(200);
    const params = create.mock.calls[0][0] as { line_items: Array<{ price_data: { unit_amount: number } }> };
    expect(params.line_items[0].price_data.unit_amount).toBe(50000 + FEE);
    expect(db.table("store_orders")[0].total_cents).toBe(50000 + FEE);
  });

  it("EFT: instructions say the amount to pay and how much of it is delivery", async () => {
    payments();
    eft();
    vi.stubEnv("STORE_EMAILS_ENABLED", "1");
    const res = await checkout(order({ paymentMethod: "eft" }));
    expect(res.status).toBe(200);
    const mail = sendTransactional.mock.calls.map((c) => c[0] as { category: string; html: string }).find((m) => m.category === "store_eft_instructions")!;
    const t = mail.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(t).toMatch(/Amount R 565 Includes delivery R 65 Reference/); // R500 + R65
  });

  it("a coupon takes money off the merchandise only; the fee is never discounted", async () => {
    sandbox();
    const res = await checkout(order({ couponCode: "welcome20" }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ subtotal_cents: 50000, discount_cents: 10000, delivery_cents: FEE, total_cents: 40000 + FEE, coupon_id: "c-20" });
  });

  it("a 100% code with a fee is NOT free: the fee is still due, by card or EFT, and the method is needed", async () => {
    sandbox();
    eft();
    const noMethod = await checkout(order({ couponCode: "FREEGIFT", paymentMethod: undefined }));
    expect(noMethod.status).toBe(400);
    expect(db.table("store_orders")).toHaveLength(0);

    const res = await checkout(order({ couponCode: "FREEGIFT", paymentMethod: "eft" }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ status: "pending", payment_method: "eft", subtotal_cents: 50000, discount_cents: 50000, delivery_cents: FEE, total_cents: FEE });
  });

  it("a 100% code with delivery at R0 fee is free, settles at once, and keeps the address", async () => {
    sandbox();
    seed({ fee: 0 });
    vi.stubEnv("STORE_EMAILS_ENABLED", "1");
    const res = await checkout(order({ couponCode: "FREEGIFT", paymentMethod: undefined }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, free: true });
    expect(db.table("store_orders")[0]).toMatchObject({ status: "paid", payment_method: "free", delivery_cents: 0, total_cents: 0, fulfilment_method: "delivery", delivery_address: { ...address, country: "ZA" } });
    expect(db.table("store_fulfilments")[0]).toMatchObject({ method: "delivery", status: "to_pack" });
  });

  it("a small total after a code is still checked against the card minimum", async () => {
    sandbox();
    seed({ fee: 100 }); // R1 fee, below what PayFast takes
    const res = await checkout(order({ couponCode: "FREEGIFT", paymentMethod: "payfast" }));
    expect(res.status).toBe(409);
    expect(db.table("store_orders")).toHaveLength(0);
  });

  it("delivery refused (400 delivery_unavailable / fulfilment) when products don't allow it, for digital-only, or for a mixed cart with one that doesn't", async () => {
    sandbox();
    seed({ allowDelivery: false });
    let res = await checkout(order());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "delivery_unavailable", field: "fulfilment" });

    seed();
    res = await checkout(order({ lines: [REVIEW] }));
    expect(await res.json()).toMatchObject({ code: "delivery_unavailable", field: "fulfilment" });

    db.table("store_products").find((p) => p.id === IDS.bundle)!.allow_delivery = false;
    res = await checkout(order({ lines: [TEE, { productId: IDS.bundle, quantity: 1, purpose: "self" }] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "delivery_unavailable" });
    expect(db.table("store_orders")).toHaveLength(0);
  });

  it.each<[string, Record<string, unknown>, string, string]>([
    ["no address", { delivery_address: undefined }, "address_required", "delivery_address"],
    ["no line1", { delivery_address: { ...address, line1: "" } }, "address_required", "delivery_address.line1"],
    ["no city", { delivery_address: { ...address, city: undefined } }, "address_required", "delivery_address.city"],
    ["no province", { delivery_address: { ...address, province: "" } }, "address_required", "delivery_address.province"],
    ["no postal code", { delivery_address: { ...address, postal_code: "" } }, "address_required", "delivery_address.postal_code"],
    ["bad province", { delivery_address: { ...address, province: "Atlantis" } }, "invalid_province", "delivery_address.province"],
    ["short postal code", { delivery_address: { ...address, postal_code: "253" } }, "invalid_postal_code", "delivery_address.postal_code"],
    ["letters in postal code", { delivery_address: { ...address, postal_code: "25a1" } }, "invalid_postal_code", "delivery_address.postal_code"],
    ["another country", { delivery_address: { ...address, country: "NA" } }, "invalid_country", "delivery_address.country"],
    ["lowercase za", { delivery_address: { ...address, country: "za" } }, "invalid_country", "delivery_address.country"],
    ["South Africa as country", { delivery_address: { ...address, country: "South Africa" } }, "invalid_country", "delivery_address.country"],
    ["no phone", { buyer: { name: "Example Buyer", email: "buyer@example.org" } }, "phone_required", "buyer.phone"],
    ["blank phone", { buyer: { name: "Example Buyer", email: "buyer@example.org", phone: "  " } }, "phone_required", "buyer.phone"],
    ["foreign phone", { buyer: { name: "Example Buyer", email: "buyer@example.org", phone: "+1 555 123 4567" } }, "invalid_phone", "buyer.phone"],
  ])("400 {error, code, field} for %s", async (_name, extra, code, field) => {
    sandbox();
    const res = await checkout(order(extra));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String), code, field });
    expect(db.table("store_orders")).toHaveLength(0);
  });

  it("tolerates delivery_address.country exactly ZA and still stores ZA", async () => {
    sandbox();
    const res = await checkout(order({ delivery_address: { ...address, country: "ZA" } }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0].delivery_address).toEqual({ ...address, country: "ZA" });
  });

  it("pickup is unchanged: free, no address stored, phone optional and kept as typed; a stray address is dropped", async () => {
    sandbox();
    const res = await checkout(order({ fulfilment: "collect", buyer: { name: "Example Buyer", email: "buyer@example.org" } }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ fulfilment_method: "collect", delivery_cents: 0, total_cents: 50000, delivery_address: null, buyer_phone: null });
    const typed = await checkout(order({ fulfilment: "none", buyer: { name: "Example Buyer", email: "buyer@example.org", phone: " 0821234567 " } }));
    expect(typed.status).toBe(200);
    expect(db.table("store_orders")[1]).toMatchObject({ fulfilment_method: "collect", delivery_cents: 0, delivery_address: null, buyer_phone: "0821234567" });
  });

  it("a digital-only order with fulfilment none is unchanged", async () => {
    sandbox();
    const res = await checkout(order({ lines: [REVIEW], fulfilment: "none", buyer: { name: "Example Buyer", email: "buyer@example.org" } }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ fulfilment_method: "none", delivery_cents: 0, total_cents: 15000 });
  });

  it("settling: the buyer confirmation and Media notice both carry the address and the fee", async () => {
    payments();
    eft();
    vi.stubEnv("STORE_EMAILS_ENABLED", "1");
    vi.stubEnv("STORE_MEDIA_NOTIFY_EMAIL", "media@example.org");
    const out = await (await checkout(order({ paymentMethod: "eft", delivery_address: { ...address, line2: "Unit 2", suburb: "Die Bult" } }))).json();
    sendTransactional.mockClear();
    who = STAFF;
    grants = ["store.manage"];
    const markPaid = (await import("@/app/api/store/admin/orders/[id]/mark-paid/route")).POST;
    expect((await markPaid(json({}), { params: Promise.resolve({ id: out.orderId }) })).status).toBe(200);
    const sent = sendTransactional.mock.calls.map((c) => c[0] as { category: string; to: string; html: string });
    const strip = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const buyer = sent.find((m) => m.category === "store_order_confirmation")!;
    expect(strip(buyer.html)).toContain("1 Example Street Unit 2 Die Bult Potchefstroom 2531 North West");
    expect(strip(buyer.html)).toContain("Delivery: R 65");
    const media = sent.find((m) => m.to === "media@example.org" && m.category !== "store_order_confirmation")!;
    expect(strip(media.html)).toContain("Deliver to");
    expect(strip(media.html)).toContain("Die Bult");
    expect(strip(media.html)).toMatch(/Delivery R 65/);
    expect(db.table("store_fulfilments")[0]).toMatchObject({ method: "delivery", status: "to_pack" });
  });

  it("a PayFast session that fails cancels the delivery order", async () => {
    sandbox();
    vi.spyOn(payfastProvider, "createCheckout").mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await checkout(order());
    expect(res.status).toBe(502);
    expect(db.table("store_orders")[0].status).toBe("cancelled");
  });
});

describe("quote and coupon validate: delivery", () => {
  const quote = async (body: unknown) => (await import("@/app/api/store/quote/route")).POST(json(body));

  it("always says whether the cart can be delivered and what the fee is; totals only include it when delivery is chosen", async () => {
    const pickup = await (await quote({ lines: [TEE] })).json();
    expect(pickup).toMatchObject({ ok: true, fulfilment: "collect", deliveryAvailable: true, deliveryFeeCents: FEE, deliveryCents: 0, totalCents: 50000, fulfilmentOptions: ["collect", "delivery"] });
    const delivery = await (await quote({ lines: [TEE], fulfilment: "delivery" })).json();
    expect(delivery).toMatchObject({ ok: true, fulfilment: "delivery", subtotalCents: 50000, deliveryCents: FEE, deliveryFeeCents: FEE, totalCents: 50000 + FEE, deliveryAvailable: true });
  });

  it("a coupon in a delivery quote discounts the merchandise only", async () => {
    const q = await (await quote({ lines: [TEE], fulfilment: "delivery", couponCode: "WELCOME20" })).json();
    expect(q).toMatchObject({ subtotalCents: 50000, discountCents: 10000, deliveryCents: FEE, totalCents: 40000 + FEE });
  });

  it("digital-only: not available, no fee", async () => {
    expect(await (await quote({ lines: [REVIEW] })).json()).toMatchObject({ deliveryAvailable: false, deliveryFeeCents: null, fulfilmentOptions: [] });
  });

  it("products that don't allow delivery: not available; asking for it is 400 delivery_unavailable", async () => {
    seed({ allowDelivery: false });
    expect(await (await quote({ lines: [TEE] })).json()).toMatchObject({ ok: true, deliveryAvailable: false, deliveryFeeCents: null, fulfilmentOptions: ["collect"] });
    const res = await quote({ lines: [TEE], fulfilment: "delivery" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "delivery_unavailable", field: "fulfilment" });
  });

  it("coupon validate: with fulfilment delivery the total includes the fee, and the code never touches it", async () => {
    const validate = (await import("@/app/api/store/coupon/validate/route")).POST;
    const out = await (await validate(json({ code: "WELCOME20", lines: [TEE], fulfilment: "delivery" }))).json();
    expect(out).toMatchObject({ ok: true, subtotalCents: 50000, deliveryCents: FEE, discountCents: 10000, totalCents: 40000 + FEE });
    const free = await (await validate(json({ code: "FREEGIFT", lines: [TEE], fulfilment: "delivery" }))).json();
    expect(free).toMatchObject({ discountCents: 50000, totalCents: FEE });
  });
});

describe("GET /api/store/shipping (public)", () => {
  it("tells the checkout the country, the nine provinces, the fee and whether delivery is on", async () => {
    const { GET } = await import("@/app/api/store/shipping/route");
    const out = await (await GET()).json();
    expect(out).toEqual({
      country: "ZA",
      provinces: ["Eastern Cape", "Free State", "Gauteng", "KwaZulu-Natal", "Limpopo", "Mpumalanga", "North West", "Northern Cape", "Western Cape"],
      feeCents: FEE,
      deliveryEnabled: true,
    });
    seed({ allowDelivery: false });
    expect((await (await GET()).json()).deliveryEnabled).toBe(false);
  });

  it("stays up when the settings row is missing: feeCents null, deliveryEnabled false", async () => {
    seed({ fee: null });
    const { GET } = await import("@/app/api/store/shipping/route");
    expect(await (await GET()).json()).toMatchObject({ country: "ZA", feeCents: null, deliveryEnabled: false });
  });

  it("stays up when the table is missing (migration not applied), and logs the miss once", async () => {
    seed({ missingSettings: true });
    const { GET } = await import("@/app/api/store/shipping/route");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await (await GET()).json()).toMatchObject({ country: "ZA", feeCents: null, deliveryEnabled: false, provinces: expect.any(Array) });
    expect((await GET()).status).toBe(200);
    expect(await (await GET()).json()).toMatchObject({ deliveryEnabled: false });
    expect(log.mock.calls.filter((c) => String(c[0]).includes("store_settings is unavailable"))).toHaveLength(1);
    log.mockRestore();
  });
});

describe("/api/store/admin/shipping", () => {
  const route = () => import("@/app/api/store/admin/shipping/route");
  const patch = async (body: unknown, method: "PATCH" | "PUT" = "PATCH") => (await route())[method](json(body, method));

  it("signed-out is 401; buyers and view-only staff can't write; buyers can't read", async () => {
    expect((await patch({ feeCents: 100 })).status).toBe(401);
    expect((await (await route()).GET()).status).toBe(401);
    who = BUYER;
    grants = ["store.manage"]; // forged grant: no users row, so not staff
    expect((await patch({ feeCents: 100 })).status).toBe(403);
    expect((await (await route()).GET()).status).toBe(403);
    who = STAFF;
    grants = ["store.view"];
    expect((await patch({ feeCents: 100 })).status).toBe(403);
    expect((await (await route()).GET()).status).toBe(200);
    expect(db.table("store_settings")[0]).toMatchObject({ shipping_fee_cents: FEE });
  });

  it("GET returns the fee from store_settings", async () => {
    who = STAFF;
    grants = ["store.view"];
    expect(await (await (await route()).GET()).json()).toEqual({ feeCents: FEE });
  });

  it("PATCH (and PUT) upsert the store_settings row, and checkout uses it at once", async () => {
    sandbox();
    who = STAFF;
    grants = ["store.manage"];
    const res = await patch({ feeCents: 8000 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, feeCents: 8000 });
    expect(db.table("store_settings")).toEqual([expect.objectContaining({ id: true, shipping_fee_cents: 8000, updated_by: STAFF.id })]);
    expect((await patch({ feeCents: 0 }, "PUT")).status).toBe(200);
    expect(await (await (await route()).GET()).json()).toEqual({ feeCents: 0 });
    await patch({ feeCents: 7000 });
    who = null;
    await checkout(order());
    expect(db.table("store_orders")[0]).toMatchObject({ delivery_cents: 7000, total_cents: 57000 });
  });

  it("a product form never writes the fee, so it can't change the store-wide fee", async () => {
    who = STAFF;
    grants = ["store.manage"];
    const { POST } = await import("@/app/api/store/admin/products/route");
    await POST(json({ title: "Example Cap", kind: "physical", price_cents: 15000, allow_delivery: true, delivery_fee_cents: 99999 }));
    expect((await (await route()).GET().then((r) => r.json())).feeCents).toBe(FEE);
  });

  it.each([[{ feeCents: -1 }], [{ feeCents: 12.5 }], [{ feeCents: "6500" }], [{ feeCents: 1_000_001 }], [{}], [{ feeCents: 100, other: 1 }], [null]])("rejects %j with 400 invalid_fee", async (body) => {
    who = STAFF;
    grants = ["store.manage"];
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "invalid_fee", field: "feeCents" });
    expect(db.table("store_settings")[0]).toMatchObject({ shipping_fee_cents: FEE });
  });

  it("GET returns feeCents null when the row isn't there yet; PATCH upserts it", async () => {
    sandbox();
    seed({ fee: null });
    who = STAFF;
    grants = ["store.manage"];
    expect(await (await (await route()).GET()).json()).toEqual({ feeCents: null });
    const res = await patch({ feeCents: 1000 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, feeCents: 1000 });
    expect(db.table("store_settings")).toEqual([expect.objectContaining({ id: true, shipping_fee_cents: 1000, updated_by: STAFF.id })]);
    who = null;
    const paid = await checkout(order());
    expect(paid.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ delivery_cents: 1000, total_cents: 51000 });
  });

  it("a missing table is 503 store_settings_unavailable on GET and PATCH", async () => {
    seed({ missingSettings: true });
    who = STAFF;
    grants = ["store.view"];
    const get = await (await route()).GET();
    expect(get.status).toBe(503);
    expect(await get.json()).toEqual({ error: expect.any(String), code: "store_settings_unavailable" });
    grants = ["store.manage"];
    const res = await patch({ feeCents: 100 });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "store_settings_unavailable" });
  });
});

describe("checkout and quote when settings are missing", () => {
  it("an empty settings table keeps the store up and refuses delivery", async () => {
    sandbox();
    seed({ fee: null });
    const res = await checkout(order());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "delivery_unavailable", field: "fulfilment" });
    expect(db.table("store_orders")).toHaveLength(0);
    const q = await (await import("@/app/api/store/quote/route")).POST(json({ lines: [TEE], fulfilment: "delivery" }));
    expect(q.status).toBe(400);
    expect(await q.json()).toMatchObject({ code: "delivery_unavailable" });
    const pickup = await (await import("@/app/api/store/quote/route")).POST(json({ lines: [TEE] }));
    expect(pickup.status).toBe(200);
    expect(await pickup.json()).toMatchObject({ ok: true, fulfilment: "collect", deliveryAvailable: false, deliveryFeeCents: null, totalCents: 50000 });
  });

  it("a missing table keeps checkout and quote up and refuses delivery", async () => {
    sandbox();
    seed({ missingSettings: true });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await checkout(order());
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "delivery_unavailable", field: "fulfilment" });
    expect(db.table("store_orders")).toHaveLength(0);
    const again = await checkout(order());
    expect(again.status).toBe(400);
    const pickup = await checkout(order({ fulfilment: "collect" }));
    expect(pickup.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ fulfilment_method: "collect", delivery_cents: 0, total_cents: 50000 });
    expect(log.mock.calls.filter((c) => String(c[0]).includes("store_settings is unavailable"))).toHaveLength(1);
    log.mockRestore();
  });
});
