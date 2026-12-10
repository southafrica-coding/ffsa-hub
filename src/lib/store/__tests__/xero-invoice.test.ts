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
const items = [{ id: "i-1", order_id: "o-1", title: "FFSA Cap", variant_label: "Brown", quantity: 2, unit_price_cents: 37500, purpose: "self" }];

function env(on = true) {
  vi.stubEnv("STORE_XERO_INVOICES_ENABLED", on ? "1" : "");
  vi.stubEnv("STORE_XERO_ITEM_CODE", "STORE");
  vi.stubEnv("STORE_XERO_CARD_ACCOUNT_CODE", "090");
}

beforeEach(() => Object.values(xero).forEach((f) => f.mockClear()));
afterEach(() => vi.unstubAllEnvs());

describe("config", () => {
  it("is off unless enabled with an item code", () => {
    expect(storeXeroConfig()).toBeNull();
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    expect(storeXeroConfig()).toBeNull();
    vi.stubEnv("STORE_XERO_ITEM_CODE", "STORE");
    expect(storeXeroConfig()).toEqual({ itemCode: "STORE", cardAccountCode: null, dueDays: 7 });
  });

  it("EFT always; card only with a clearing account; never free or R0", () => {
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    vi.stubEnv("STORE_XERO_ITEM_CODE", "STORE");
    const cfg = storeXeroConfig();
    expect(storeInvoiceApplies({ payment_method: "eft", total_cents: 100 }, cfg)).toBe(true);
    expect(storeInvoiceApplies({ payment_method: "payfast", total_cents: 100 }, cfg)).toBe(false);
    expect(storeInvoiceApplies({ payment_method: "free", total_cents: 0 }, cfg)).toBe(false);
    vi.stubEnv("STORE_XERO_CARD_ACCOUNT_CODE", "090");
    expect(storeInvoiceApplies({ payment_method: "stripe", total_cents: 100 }, storeXeroConfig())).toBe(true);
    expect(storeInvoiceApplies({ payment_method: "eft", total_cents: 0 }, storeXeroConfig())).toBe(false);
  });
});

describe("lines", () => {
  it("unit price × qty per item, then delivery and the coupon", () => {
    const { lineItems, quantities } = storeInvoiceLines(baseOrder as never, items as never, "STORE");
    expect(lineItems).toEqual([
      { itemCode: "STORE", description: "FFSA Cap (Brown)", amount: 375 },
      { itemCode: "STORE", description: "Delivery", amount: 99 },
      { itemCode: "STORE", description: "Discount (coupon)", amount: -50 },
    ]);
    expect(quantities).toEqual([2, 1, 1]);
  });
});

describe("invoiceStoreOrder", () => {
  it("does nothing when off", async () => {
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items });
    expect(await invoiceStoreOrder(db.client, "o-1", vi.fn())).toEqual({ outcome: "off" });
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
  });

  it("card: raises, pays, attaches the PDF and remembers it, once", async () => {
    env();
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items });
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
    const db = createMemoryDb({ store_orders: [{ ...baseOrder, payment_method: "eft", status: "pending", paid_at: null }], store_order_items: items });
    const send = vi.fn(async (_m: Record<string, unknown>) => ({ ok: true }));
    expect((await invoiceStoreOrder(db.client, "o-1", send)).outcome).toBe("sent");
    expect(xero.createXeroInvoicePayment).not.toHaveBeenCalled();
    expect((send.mock.calls[0][0] as { category: string }).category).toBe("store_invoice");
  });

  it("re-uses an invoice already on the order (e.g. the email failed last time)", async () => {
    env();
    const db = createMemoryDb({ store_orders: [{ ...baseOrder, xero_invoice_id: "inv-9", xero_invoice_number: "INV-0009", xero_payment_id: "pay-9" }], store_order_items: items });
    const send = vi.fn(async (_m: Record<string, unknown>) => ({ ok: true }));
    expect((await invoiceStoreOrder(db.client, "o-1", send)).outcome).toBe("sent");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(xero.createXeroInvoicePayment).not.toHaveBeenCalled();
  });

  it("keeps a Xero failure on the order and sends nothing", async () => {
    env();
    xero.createScheduledInvoice.mockResolvedValueOnce({ success: false, error: "Xero ZA not connected or token expired" } as never);
    const db = createMemoryDb({ store_orders: [{ ...baseOrder }], store_order_items: items });
    const send = vi.fn();
    const r = await invoiceStoreOrder(db.client, "o-1", send);
    expect(r.outcome).toBe("error");
    expect(send).not.toHaveBeenCalled();
    expect(String(db.table("store_orders")[0].invoice_error)).toContain("not connected");
  });
});
