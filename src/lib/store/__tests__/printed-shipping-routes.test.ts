import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb, storeRpcs, storeTriggers, type MemoryDb } from "../testing/memory-db";
import { catalogue, IDS, tee } from "../testing/fixtures";
import { storeInvoiceLines } from "../xero-invoice";
import type { StoreProduct } from "../types";
import { storeStripeClient } from "../stripe";
import { resetStoreSettingsUnavailableLog } from "@/services/store";

vi.mock("server-only", () => ({}));

// The printed Year-End Review's own R 60 shipping, end to end through the
// real checkout / quote routes. Same harness as shipping-routes.test.ts: one in-memory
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


const PRINT_ID = "00000000-0000-4000-8000-0000000000b1";
const R60 = 6000;
/** The row as docs/store-printed-review.md proposes it: delivery and collection, ready 15 February 2027. */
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

/**
 * Like prod today: no store-wide fee (store_settings empty unless `fee`), and
 * every other physical product (the caps stand-in: the tee, the bundle) is
 * collect-only.
 */
function seed(opts: { fee?: number | null } = {}) {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    store_products: [...catalogue.products, printed],
    store_variants: catalogue.variants,
    store_coupons: [],
    store_settings: opts.fee == null ? [] : [{ id: true, shipping_fee_cents: opts.fee, updated_by: null, updated_at: "2026-11-01T00:00:00Z" }],
  };
  db = createMemoryDb(tables, {
    rpc: storeRpcs,
    triggers: storeTriggers,
    unique: { store_products: [["slug"]], store_coupons: [["code"]], store_coupon_redemptions: [["order_id"]], store_stripe_events: [["event_id"]], store_settings: [["id"]] },
  });
}

const json = (body: unknown) => new Request("https://hub.test/x", { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": "7.7.7.8" }, body: JSON.stringify(body) });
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
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_store_print_fake");
  vi.stubEnv("STORE_STRIPE_WEBHOOK_SECRET", "whsec_store_print_fake"); // test-scoped stub, unstubbed after each test
}
function eft() {
  vi.stubEnv("STORE_EFT_BANK", "Example Bank");
  vi.stubEnv("STORE_EFT_ACCOUNT_NAME", "Example Account");
  vi.stubEnv("STORE_EFT_ACCOUNT_NUMBER", "000000000");
  vi.stubEnv("STORE_EFT_BRANCH_CODE", "000000");
}

const PRINT = { productId: PRINT_ID, quantity: 1, purpose: "self" };
const TEE = { productId: IDS.tee, variantId: IDS.teeM, quantity: 1, purpose: "self" };
const REVIEW = { productId: IDS.review, quantity: 1, purpose: "self" };
const address = { line1: "1 Example Street", city: "Potchefstroom", province: "North West", postal_code: "2531" };
const order = (extra: Record<string, unknown> = {}) => ({
  lines: [PRINT],
  buyer: { name: "Example Buyer", email: "buyer@example.org", phone: "082 123 4567" },
  fulfilment: "delivery",
  delivery_address: address,
  paymentMethod: "payfast",
  ...extra,
});
const checkout = async (body: unknown) => (await import("@/app/api/store/checkout/route")).POST(json(body));
const quote = async (body: unknown) => (await import("@/app/api/store/quote/route")).POST(json(body));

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

describe("printed Year-End Review: checkout with shipping (no store-wide fee set)", () => {
  it("PayFast: the order and the amount sent include R 60, once", async () => {
    sandbox();
    const res = await checkout(order());
    expect(res.status).toBe(200);
    expect((await res.json()).next).toContain(`amount=${((32000 + R60) / 100).toFixed(2)}`);
    expect(db.table("store_orders")[0]).toMatchObject({ status: "pending", fulfilment_method: "delivery", subtotal_cents: 32000, delivery_cents: R60, total_cents: 32000 + R60, delivery_address: { ...address, country: "ZA" } });
  });

  it("three copies still pay R 60 shipping once", async () => {
    sandbox();
    await checkout(order({ lines: [{ ...PRINT, quantity: 3 }] }));
    expect(db.table("store_orders")[0]).toMatchObject({ subtotal_cents: 96000, delivery_cents: R60, total_cents: 96000 + R60 });
  });

  it("the printed book with a digital edition: R 60 once, the digital line rides along", async () => {
    sandbox();
    await checkout(order({ lines: [PRINT, REVIEW] }));
    expect(db.table("store_orders")[0]).toMatchObject({ subtotal_cents: 32000 + 15000, delivery_cents: R60, total_cents: 47000 + R60 });
  });

  it("Stripe: the session charges the exact total including R 60", async () => {
    payments();
    stripeOn();
    const create = vi.spyOn(storeStripeClient().checkout.sessions, "create").mockResolvedValue({ id: "cs_test_print_1", url: "https://checkout.stripe.com/c/pay/cs_test_print_1" } as never);
    const res = await checkout(order({ paymentMethod: "stripe" }));
    expect(res.status).toBe(200);
    const params = create.mock.calls[0][0] as { line_items: Array<{ price_data: { unit_amount: number } }> };
    expect(params.line_items[0].price_data.unit_amount).toBe(32000 + R60);
    expect(db.table("store_orders")[0]).toMatchObject({ delivery_cents: R60, total_cents: 32000 + R60 });
  });

  it("EFT: the instructions say R 380, including R 60 delivery", async () => {
    payments();
    eft();
    vi.stubEnv("STORE_EMAILS_ENABLED", "1");
    expect((await checkout(order({ paymentMethod: "eft" }))).status).toBe(200);
    const mail = sendTransactional.mock.calls.map((c) => c[0] as { category: string; html: string }).find((m) => m.category === "store_eft_instructions")!;
    const t = mail.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(t).toMatch(/Amount R 380 Includes delivery R 60 Bank/);
  });

  it("ignores any fee, total or price the browser sends", async () => {
    sandbox();
    const res = await checkout(order({ deliveryCents: 0, delivery_cents: 0, feeCents: 0, deliveryFeeCents: 0, shippingFee: 0, totalCents: 1, total_cents: 1, lines: [{ ...PRINT, unitPriceCents: 1 }] }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ delivery_cents: R60, total_cents: 32000 + R60 });
  });

  it("is R 60 even when a different store-wide fee is set (that fee is for other products)", async () => {
    sandbox();
    seed({ fee: 9900 });
    await checkout(order());
    expect(db.table("store_orders")[0]).toMatchObject({ delivery_cents: R60, total_cents: 32000 + R60 });
  });

  it("the Xero invoice carries the R 60 as a Delivery line", () => {
    const { lineItems } = storeInvoiceLines(
      { delivery_cents: R60, discount_cents: 0 },
      [{ product_id: PRINT_ID, title: printed.title, variant_label: null, quantity: 1, unit_price_cents: 32000, purpose: "self" }],
      new Map([[PRINT_ID, "STORE-YER-2026-PRINT"]])
    );
    expect(lineItems).toEqual([
      expect.objectContaining({ itemCode: "STORE-YER-2026-PRINT", amount: 320 }),
      expect.objectContaining({ itemCode: null, description: "Delivery", amount: 60 }),
    ]);
  });
});

describe("printed Year-End Review: collection and other carts", () => {
  it("collection is free: no fee on the order", async () => {
    sandbox();
    const res = await checkout(order({ fulfilment: "collect", delivery_address: undefined }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ fulfilment_method: "collect", delivery_cents: 0, total_cents: 32000, delivery_address: null });
  });

  it("a cart with the printed book and a collect-only item (like the caps) can't be shipped", async () => {
    sandbox();
    const res = await checkout(order({ lines: [PRINT, TEE] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "delivery_unavailable", field: "fulfilment" });
    expect(db.table("store_orders")).toHaveLength(0);
    const q = await (await quote({ lines: [PRINT, TEE] })).json();
    expect(q).toMatchObject({ deliveryAvailable: false, deliveryFeeCents: null, fulfilmentOptions: ["collect"] });
  });

  it("carts without the printed book never get R 60, and stay collect-only with no store-wide fee", async () => {
    sandbox();
    const res = await checkout(order({ lines: [TEE] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "delivery_unavailable" });
    expect(await (await quote({ lines: [TEE] })).json()).toMatchObject({ deliveryAvailable: false, deliveryFeeCents: null, fulfilmentOptions: ["collect"] });
  });

  it("caps-like products are unchanged: collect only and free, even with a store-wide fee set", async () => {
    sandbox();
    seed({ fee: 9900 });
    expect((await checkout(order({ lines: [TEE] }))).status).toBe(400);
    const res = await checkout(order({ lines: [TEE], fulfilment: "collect", delivery_address: undefined }));
    expect(res.status).toBe(200);
    expect(db.table("store_orders")[0]).toMatchObject({ fulfilment_method: "collect", delivery_cents: 0, total_cents: 25000 });
  });

  it("quote: offers shipping at R 60 for the printed book with no store-wide fee", async () => {
    const pickup = await (await quote({ lines: [PRINT] })).json();
    expect(pickup).toMatchObject({ ok: true, fulfilment: "collect", deliveryAvailable: true, deliveryFeeCents: R60, deliveryCents: 0, totalCents: 32000, fulfilmentOptions: ["collect", "delivery"] });
    const ship = await (await quote({ lines: [PRINT], fulfilment: "delivery" })).json();
    expect(ship).toMatchObject({ ok: true, fulfilment: "delivery", deliveryCents: R60, totalCents: 32000 + R60 });
    expect(ship.items[0].preorder).toEqual({ label: "15 February 2027", printed: true });
  });
});
