import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb } from "../testing/memory-db";

vi.mock("server-only", () => ({}));
const xero = vi.hoisted(() => ({
  createScheduledInvoice: vi.fn(async (_s: unknown, _p: Record<string, unknown>) => ({ success: true, invoiceId: "inv-1", invoiceNumber: "INV-0001", status: "AUTHORISED" })),
  createXeroInvoicePayment: vi.fn(async (_s: unknown, _r: unknown, _p: Record<string, unknown>) => ({ ok: true as const, paymentId: "pay-1" })),
  getXeroInvoiceForEmail: vi.fn(async () => ({ ok: true as const, onlineUrl: null, pdfBase64: Buffer.from("%PDF-1.4").toString("base64"), invoiceNumber: "INV-0001", total: 0, amountDue: 0, currencyCode: "ZAR", dueDate: "", contactName: "" })),
  markXeroInvoiceSent: vi.fn(async () => true),
  voidInvoice: vi.fn(async () => ({ success: true })),
}));
vi.mock("@/services/xero", () => xero);

import { invoiceStoreOrder, storeInvoiceApplies, storeInvoiceLines, storeXeroConfig } from "../xero-invoice";

const baseOrder = {
  id: "o-1",
  reference: "ST-ABC123",
  buyer_email: "buyer@example.org",
  buyer_name: "Example Buyer",
  status: "paid",
  payment_method: "payfast",
  fulfilment_method: "delivery",
  subtotal_cents: 75000,
  delivery_cents: 9900,
  discount_cents: 5000,
  total_cents: 79900,
  provider_payment_id: "pf-1",
  paid_at: "2026-12-10T07:00:00Z",
  xero_invoice_id: null,
  xero_invoice_number: null,
  xero_payment_id: null,
  invoice_emailed_at: null,
};
const items = [{ id: "i-1", order_id: "o-1", product_id: "p-brown", title: "FFSA Cap", variant_label: "Brown", quantity: 2, unit_price_cents: 37500, purpose: "self" }];
// Each product has its own Xero item (migration 513).
const products = [
  { id: "p-brown", title: "FFSA Cap – Brown", xero_item_code: "STORE-CAP-BROWN" },
  { id: "p-cream", title: "FFSA Cap – Cream / Navy", xero_item_code: "STORE-CAP-CREAM" },
  { id: "p-yer", title: "Year-End Review 2026", xero_item_code: "STORE-YER-2026" },
  { id: "p-nocode", title: "Mug", xero_item_code: null },
];
const codeMap = new Map(products.map((p) => [p.id, p.xero_item_code]));

function env(on = true) {
  vi.stubEnv("STORE_XERO_INVOICES_ENABLED", on ? "1" : "");
  vi.stubEnv("STORE_XERO_CARD_ACCOUNT_CODE", "090");
}

beforeEach(() => Object.values(xero).forEach((f) => f.mockClear()));
afterEach(() => vi.unstubAllEnvs());

describe("config", () => {
  it("is off unless enabled; needs no shared item code", () => {
    expect(storeXeroConfig()).toBeNull();
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    expect(storeXeroConfig()).toEqual({ cardAccountCode: null, salesAccountCode: "1000", dueDays: 7 });
    // A leftover shared code is ignored.
    vi.stubEnv("STORE_XERO_ITEM_CODE", "STORE");
    expect(storeXeroConfig()).not.toHaveProperty("itemCode");
  });

  it("EFT always; card only with a clearing account; never free or R0", () => {
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    const cfg = storeXeroConfig();
    expect(storeInvoiceApplies({ payment_method: "eft", total_cents: 100 }, cfg)).toBe(true);
    expect(storeInvoiceApplies({ payment_method: "payfast", total_cents: 100 }, cfg)).toBe(false);
    expect(storeInvoiceApplies({ payment_method: "free", total_cents: 0 }, cfg)).toBe(false);
    vi.stubEnv("STORE_XERO_CARD_ACCOUNT_CODE", "090");
    expect(storeInvoiceApplies({ payment_method: "stripe", total_cents: 100 }, storeXeroConfig())).toBe(true);
    expect(storeInvoiceApplies({ payment_method: "eft", total_cents: 0 }, storeXeroConfig())).toBe(false);
  });

  it("sales account for delivery and coupon lines defaults to 1000 and can be overridden", () => {
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    vi.stubEnv("STORE_XERO_SALES_ACCOUNT_CODE", "1010");
    expect(storeXeroConfig()?.salesAccountCode).toBe("1010");
  });
});

describe("lines", () => {
  it("unit price × qty per item with its own code, then delivery and the coupon on the sales account", () => {
    const { lineItems, quantities, missing } = storeInvoiceLines(baseOrder as never, items as never, codeMap);
    expect(lineItems).toEqual([
      { itemCode: "STORE-CAP-BROWN", description: "FFSA Cap (Brown)", amount: 375 },
      { itemCode: null, accountCode: "1000", taxType: "NONE", description: "Delivery", amount: 99 },
      { itemCode: null, accountCode: "1000", taxType: "NONE", description: "Discount (coupon)", amount: -50 },
    ]);
    expect(quantities).toEqual([2, 1, 1]);
    expect(missing).toEqual([]);
  });

  it("different products get different codes, and the lines still add up to the order total", () => {
    const two = [
      ...items,
      { id: "i-2", order_id: "o-1", product_id: "p-yer", title: "Year-End Review 2026", variant_label: null, quantity: 1, unit_price_cents: 20000, purpose: "self" },
    ];
    const order = { delivery_cents: 9900, discount_cents: 5000 };
    const { lineItems, quantities } = storeInvoiceLines(order as never, two as never, codeMap);
    expect(lineItems.map((l) => l.itemCode)).toEqual(["STORE-CAP-BROWN", "STORE-YER-2026", null, null]);
    const total = lineItems.reduce((n, l, k) => n + l.amount * quantities[k], 0);
    expect(total).toBe((2 * 37500 + 20000 + 9900 - 5000) / 100);
  });

  it("a product with no code (or not found) is reported, with no shared fallback", () => {
    const mixed = [
      ...items,
      { id: "i-3", order_id: "o-1", product_id: "p-nocode", title: "Mug", variant_label: null, quantity: 1, unit_price_cents: 9000, purpose: "self" },
      { id: "i-4", order_id: "o-1", product_id: "p-gone", title: "Old thing", variant_label: null, quantity: 1, unit_price_cents: 1000, purpose: "self" },
    ];
    const { lineItems, missing } = storeInvoiceLines({ delivery_cents: 0, discount_cents: 0 } as never, mixed as never, codeMap);
    expect(missing).toEqual(["Mug", "Old thing"]);
    expect(lineItems.filter((l) => !l.itemCode).map((l) => l.description)).toEqual(["Mug", "Old thing"]);
    expect(JSON.stringify(lineItems)).not.toContain('"STORE"');
  });

  it("a blank code counts as missing", () => {
    const { missing } = storeInvoiceLines({ delivery_cents: 0, discount_cents: 0 } as never, items as never, new Map([["p-brown", "  "]]));
    expect(missing).toEqual(["FFSA Cap"]);
  });
});

describe("invoiceStoreOrder", () => {
  it("does nothing when off", async () => {
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items, store_products: products });
    expect(await invoiceStoreOrder(db.client, "o-1", vi.fn())).toEqual({ outcome: "off" });
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
  });

  it("card: raises, pays, attaches the PDF and remembers it, once", async () => {
    env();
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items, store_products: products });
    const send = vi.fn(async (_m: Record<string, unknown>) => ({ ok: true }));
    expect(await invoiceStoreOrder(db.client, "o-1", send)).toEqual({ outcome: "sent", invoiceNumber: "INV-0001" });
    expect(xero.createScheduledInvoice.mock.calls[0][1]).toMatchObject({ region: "za", reference: "ST-ABC123", approve: true, xeroEmail: false, currencyCode: "ZAR" });
    expect(xero.createXeroInvoicePayment.mock.calls[0][2]).toMatchObject({ invoiceId: "inv-1", accountCode: "090", amount: 799 });
    const mail = send.mock.calls[0][0] as { category: string; attachments: Array<{ filename: string; content: Buffer }> };
    expect(mail.category).toBe("store_receipt");
    expect(mail.attachments[0].filename).toBe("Invoice INV-0001.pdf");
    const row = db.table("store_orders")[0];
    expect(row.xero_invoice_id).toBe("inv-1");
    expect(row.invoice_emailed_at).toBeTruthy();
    // Again: nothing new.
    expect((await invoiceStoreOrder(db.client, "o-1", send)).outcome).toBe("skipped");
    expect(xero.createScheduledInvoice).toHaveBeenCalledTimes(1);
  });

  it("EFT: unpaid invoice, no payment, due in 7 days", async () => {
    env();
    const db = createMemoryDb({ store_orders: [{ ...baseOrder, payment_method: "eft", status: "pending", paid_at: null }], store_order_items: items, store_products: products });
    const send = vi.fn(async (_m: Record<string, unknown>) => ({ ok: true }));
    expect((await invoiceStoreOrder(db.client, "o-1", send)).outcome).toBe("sent");
    expect(xero.createXeroInvoicePayment).not.toHaveBeenCalled();
    expect((send.mock.calls[0][0] as { category: string }).category).toBe("store_invoice");
  });

  it("re-uses an invoice already on the order (e.g. the email failed last time)", async () => {
    env();
    const db = createMemoryDb({ store_orders: [{ ...baseOrder, xero_invoice_id: "inv-9", xero_invoice_number: "INV-0009", xero_payment_id: "pay-9" }], store_order_items: items, store_products: products });
    const send = vi.fn(async (_m: Record<string, unknown>) => ({ ok: true }));
    expect((await invoiceStoreOrder(db.client, "o-1", send)).outcome).toBe("sent");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(xero.createXeroInvoicePayment).not.toHaveBeenCalled();
  });

  it("keeps a Xero failure on the order and sends nothing", async () => {
    env();
    xero.createScheduledInvoice.mockResolvedValueOnce({ success: false, error: "Xero ZA not connected or token expired" } as never);
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items, store_products: products });
    const send = vi.fn();
    const r = await invoiceStoreOrder(db.client, "o-1", send);
    expect(r.outcome).toBe("error");
    expect(send).not.toHaveBeenCalled();
    expect(String(db.table("store_orders")[0].invoice_error)).toContain("not connected");
  });

  it("sends each product's own item code, and delivery/coupon lines carry none", async () => {
    env();
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items, store_products: products });
    expect((await invoiceStoreOrder(db.client, "o-1", vi.fn(async () => ({ ok: true })))).outcome).toBe("sent");
    const p = xero.createScheduledInvoice.mock.calls[0][1] as { lineItems: Array<Record<string, unknown>>; lineQuantities: number[] };
    expect(p.lineItems).toEqual([
      { itemCode: "STORE-CAP-BROWN", description: "FFSA Cap (Brown)", amount: 375 },
      { itemCode: null, accountCode: "1000", taxType: "NONE", description: "Delivery", amount: 99 },
      { itemCode: null, accountCode: "1000", taxType: "NONE", description: "Discount (coupon)", amount: -50 },
    ]);
    expect(p.lineQuantities).toEqual([2, 1, 1]);
  });

  it("no item code on a product: no invoice, and invoice_error names the product", async () => {
    env();
    const noCode = [{ ...items[0], product_id: "p-nocode", title: "Mug", variant_label: null }];
    const db = createMemoryDb({ store_orders: [{ ...baseOrder, payment_method: "eft", status: "pending" }], store_order_items: noCode, store_products: products });
    const send = vi.fn();
    const r = await invoiceStoreOrder(db.client, "o-1", send);
    expect(r.outcome).toBe("error");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    const row = db.table("store_orders")[0];
    expect(String(row.invoice_error)).toContain('"Mug"');
    expect(String(row.invoice_error)).toContain("xero_item_code");
    expect(row.xero_invoice_id).toBeNull();
  });

  it("one product of several without a code still blocks the whole invoice, even with STORE_XERO_ITEM_CODE set", async () => {
    env();
    vi.stubEnv("STORE_XERO_ITEM_CODE", "STORE");
    const mixed = [items[0], { ...items[0], id: "i-2", product_id: "p-nocode", title: "Mug", variant_label: null }];
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: mixed, store_products: products });
    expect((await invoiceStoreOrder(db.client, "o-1", vi.fn())).outcome).toBe("error");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(String(db.table("store_orders")[0].invoice_error)).toContain('"Mug"');
  });

  it("migration 513 not applied: no invoice, and the error says so", async () => {
    env();
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items }, { missingTables: ["store_products"] });
    expect((await invoiceStoreOrder(db.client, "o-1", vi.fn())).outcome).toBe("error");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(String(db.table("store_orders")[0].invoice_error)).toContain("513");
  });

  it("card orders still need STORE_XERO_CARD_ACCOUNT_CODE", async () => {
    env();
    vi.stubEnv("STORE_XERO_CARD_ACCOUNT_CODE", "");
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items, store_products: products });
    expect((await invoiceStoreOrder(db.client, "o-1", vi.fn())).outcome).toBe("skipped");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
  });
});
