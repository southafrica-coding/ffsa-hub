/** @vitest-environment happy-dom */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb, type MemoryDb } from "@/lib/store/testing/memory-db";

vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children?: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("notFound"); }, redirect: () => { throw new Error("redirect"); }, useRouter: () => ({ refresh: () => {} }) }));

let db: MemoryDb;
let orderRows: Array<Record<string, unknown>> = [];
vi.mock("@/lib/store/db", () => ({ storeAdminClient: () => db.client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "buyer-1", email: "buyer@example.org", email_confirmed_at: "2026-01-01T00:00:00Z" } } }) } }) }));
vi.mock("@/services/store", async (orig) => ({
  ...(await orig<typeof import("@/services/store")>()),
  listBuyerOrders: async () => ({ data: orderRows, error: null }),
  listCodesForItems: async () => ({ data: [], error: null }),
}));

const LINE = "Shipping and collection open on 15 February 2027.";
const ORDER_ID = "11111111-1111-4111-8111-111111111111";

const order = (over: Record<string, unknown> = {}) => ({
  id: ORDER_ID, reference: "ST-PRINT1", buyer_email: "buyer@example.org", buyer_name: "Buyer", buyer_user_id: "buyer-1", status: "paid", payment_method: "payfast",
  subtotal_cents: 32000, delivery_cents: 0, discount_cents: 0, total_cents: 32000, fulfilment_method: "collect", created_at: "2026-12-11T09:00:00Z", ...over,
});
const item = (product_id: string, title: string) => ({ id: `i-${product_id}`, order_id: ORDER_ID, product_id, variant_id: null, title, variant_label: null, quantity: 1, unit_price_cents: 32000, purpose: "self", gift_recipient_email: null, gift_message: null });

beforeEach(() => {
  db = createMemoryDb({
    store_products: [{ id: "p-print", slug: "yearendreview2026-print" }, { id: "p-cap", slug: "ffsa-cap-brown" }],
    store_orders: [order()],
    store_order_items: [item("p-print", "Year-End Review 2026 (Printed)")],
  });
});

async function thanks() {
  const { default: Page } = await import("./thanks/page");
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ order: ORDER_ID }) }));
}
async function orders() {
  const { default: Page } = await import("./orders/page");
  return renderToStaticMarkup(await Page());
}
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");

describe("thanks page", () => {
  it("a paid order with the printed book says when shipping and collection open", async () => {
    expect(plain(await thanks())).toContain(LINE);
  });

  it("a paid order without it does not", async () => {
    db.table("store_order_items").splice(0, 1, item("p-cap", "FFSA Cap"));
    const t = plain(await thanks());
    expect(t).not.toContain("15 February 2027");
    expect(t).toContain("It's yours");
  });

  it("an unpaid order says nothing about the date yet", async () => {
    db.table("store_orders")[0].status = "pending";
    db.table("store_orders")[0].payment_method = "eft";
    expect(plain(await thanks())).not.toContain("15 February 2027");
  });
});

describe("My orders", () => {
  const withItems = (items: unknown[], f: unknown = { status: "preorder", method: "collect", tracking: null }, over: Record<string, unknown> = {}) => [{ ...order(over), store_order_items: items, store_fulfilments: f }];

  it("an order with the printed book, waiting as a preorder, says when it opens", async () => {
    orderRows = withItems([item("p-print", "Year-End Review 2026 (Printed)")]);
    const t = plain(await orders());
    expect(t).toContain(LINE);
    expect(t).toContain("Preorder");
  });

  it("an order without it does not", async () => {
    orderRows = withItems([item("p-cap", "FFSA Cap")]);
    expect(plain(await orders())).not.toContain("15 February 2027");
  });

  it("once the book has been collected or shipped, the line is gone", async () => {
    orderRows = withItems([item("p-print", "Year-End Review 2026 (Printed)")], { status: "collected", method: "collect", tracking: null });
    expect(plain(await orders())).not.toContain("15 February 2027");
  });

  it("only the order that includes the book gets the line", async () => {
    orderRows = [...withItems([item("p-print", "Year-End Review 2026 (Printed)")]), ...withItems([item("p-cap", "FFSA Cap")], { status: "to_pack", method: "collect", tracking: null }, { id: "22222222-2222-4222-8222-222222222222", reference: "ST-CAP001" })];
    const html = await orders();
    expect(html.split(LINE)).toHaveLength(2);
  });
});
