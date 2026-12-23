// Store emails, 10 Dec 2026 round: fluid frame, stacked EFT details,
// library steps only for digital orders, prices on confirmations, Reply-To
// media@ on every Store email, and the Xero invoice email.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ffsaEmailDocument } from "@/lib/email/ffsa-chrome";
import {
  STORE_HELP_EMAIL,
  STORE_REPLY_TO,
  eftInstructionsEmail,
  fulfilmentEmail,
  orderConfirmationEmail,
  purchasesEmail,
  storeInvoiceEmail,
} from "../emails";
import type { StoreOrder, StoreOrderItem } from "../types";

const sendTransactional = vi.hoisted(() => vi.fn(async (_input: Record<string, unknown>) => ({ ok: true as const, id: "x" })));
vi.mock("@/lib/email/send-transactional", () => ({ sendTransactional }));

const order = {
  id: "11111111-1111-4111-8111-111111111111",
  reference: "ST-ABC123",
  buyer_email: "buyer@example.org",
  buyer_name: "Example Buyer",
  buyer_user_id: null,
  status: "paid",
  payment_method: "payfast",
  fulfilment_method: "collect",
  subtotal_cents: 75000,
  delivery_cents: 0,
  discount_cents: 0,
  total_cents: 75000,
} as unknown as StoreOrder;

const cap: StoreOrderItem = {
  id: "item-cap",
  order_id: order.id,
  product_id: "p-cap",
  variant_id: null,
  title: "FFSA Cap – Brown",
  variant_label: null,
  quantity: 2,
  unit_price_cents: 37500,
  purpose: "self",
  gift_recipient_email: null,
  gift_message: null,
};
const review: StoreOrderItem = { ...cap, id: "item-yer", product_id: "p-yer", title: "Year-End Review 2026", quantity: 1, unit_price_cents: 4000 };
const links = { library: "https://www.ffsahub.com/store/library", orders: "https://www.ffsahub.com/store/orders" };

afterEach(() => {
  vi.unstubAllEnvs();
  sendTransactional.mockClear();
});

describe("shared FFSA frame", () => {
  it("is fluid (100% up to 600px), with a fixed 600 only for Outlook", () => {
    const html = ffsaEmailDocument({ bodyHtml: "<p>x</p>" });
    expect(html).toContain("width:100%;max-width:600px");
    expect(html).toContain('<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600"');
    const outsideMso = html.replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, "");
    expect(outsideMso).not.toMatch(/width="600"/);
    expect(html).toContain("@media only screen and (max-width: 480px)");
  });
});

describe("order confirmation", () => {
  it("lists each line with quantity, unit price and line total, then the order total", () => {
    const m = orderConfirmationEmail({ ...order, subtotal_cents: 79000, total_cents: 79000 }, [cap, review], links);
    expect(m.html).toContain("2 × R\u00a0375");
    expect(m.html).toContain("R\u00a0750");
    expect(m.html).toContain("1 × R\u00a040");
    expect(m.text).toMatch(/Subtotal\s+R\s790/);
    expect(m.text).toMatch(/Total\s+R\s790/);
  });

  it("physical-only orders get no My Library or PDF instructions", () => {
    const m = orderConfirmationEmail(order, [cap], links);
    expect(m.html).not.toContain("My Library");
    expect(m.html).not.toContain("PDF");
    expect(m.html).not.toContain("How to access your purchase later");
    expect(m.html).toContain(STORE_HELP_EMAIL);
  });

  it("orders with something to read keep the library steps", () => {
    const m = orderConfirmationEmail(order, [cap, review], { ...links, reads: [{ title: review.title, url: "https://www.ffsahub.com/store/library/p-yer" }] });
    expect(m.html).toContain("How to access your purchase later");
  });

  it("delivery shows in the totals, not twice", () => {
    const m = orderConfirmationEmail(
      { ...order, fulfilment_method: "delivery", delivery_cents: 9900, total_cents: 84900, delivery_address: { line1: "12 Tom Street", line2: null, suburb: null, city: "Potchefstroom", postal_code: "2531", province: "North West" } } as unknown as StoreOrder,
      [cap],
      links
    );
    expect(m.text).toMatch(/Delivery\s+R\s99/);
    expect(m.text).not.toContain("Delivery: R\u00a099");
  });
});

describe("resend purchases", () => {
  it("physical-only purchases get no library steps", () => {
    const m = purchasesEmail([{ reference: "ST-ABC123", items: ["FFSA Cap – Brown × 2"] }], "https://www.ffsahub.com/store/auth/confirm?x=1");
    expect(m.html).not.toContain("How to access your purchase later");
  });
});

describe("EFT bank details", () => {
  const bank = { bank: "FNB", accountName: "Fire & Fragrance South Africa", accountNumber: "62000000000", branchCode: "250655" };
  it("stacks reference, account number and branch code, one per row, whole", () => {
    const m = eftInstructionsEmail({ ...order, payment_method: "eft", status: "pending" } as StoreOrder, bank, "https://www.ffsahub.com/store/thanks?x", { items: [cap] });
    for (const v of ["ST-ABC123", "62000000000", "250655"]) {
      expect(m.html).toMatch(new RegExp(`user-select:all;">${v}</p>`));
    }
    // No multi-column coordinate row any more.
    expect(m.html).not.toContain("display:inline-block;vertical-align:top;margin:0 28px");
    expect(m.html).toContain("2 × R\u00a0375");
  });

  it("says the invoice follows only when it will", () => {
    const eft = { ...order, payment_method: "eft", status: "pending" } as StoreOrder;
    expect(eftInstructionsEmail(eft, bank, "u").html).not.toContain("invoice");
    expect(eftInstructionsEmail(eft, bank, "u", { invoiceToFollow: true }).html).toContain("We're also emailing you an invoice");
  });
});

describe("invoice email", () => {
  it("unpaid (EFT) and paid (card) wording", () => {
    const unpaid = storeInvoiceEmail({ ...order, payment_method: "eft" } as StoreOrder, [cap], { number: "INV-0042", paid: false, pdfAttached: true }, { orderUrl: "u" });
    expect(unpaid.subject).toBe("Invoice INV-0042 for order ST-ABC123");
    expect(unpaid.html).toContain("Pay it by EFT");
    const paid = storeInvoiceEmail(order, [cap], { number: "INV-0043", paid: true, pdfAttached: true }, { orderUrl: "u" });
    expect(paid.subject).toBe("Receipt for order ST-ABC123 (invoice INV-0043)");
    expect(paid.html).toContain("It's paid");
  });
});

describe("Reply-To", () => {
  it("media@ is the Store's only reply address", () => {
    expect(STORE_REPLY_TO).toBe("media@ffsouthafrica.com");
  });

  it("every Store email is sent with Reply-To media@, attachments passed through", async () => {
    vi.stubEnv("STORE_EMAILS_ENABLED", "1");
    const { sendStoreEmail } = await import("../emails");
    const m = fulfilmentEmail({ reference: "ST-ABC123" }, "shipped", null, "u");
    await sendStoreEmail({ to: "buyer@example.org", ...m, category: "store_fulfilment" });
    await sendStoreEmail({ to: "buyer@example.org", ...m, category: "store_invoice", attachments: [{ filename: "Invoice INV-1.pdf", content: Buffer.from("%PDF"), contentType: "application/pdf" }] });
    expect(sendTransactional).toHaveBeenCalledTimes(2);
    expect(sendTransactional.mock.calls[0][0].replyTo).toBe("media@ffsouthafrica.com");
    expect(sendTransactional.mock.calls[0][0].attachments).toBeUndefined();
    expect(sendTransactional.mock.calls[1][0].replyTo).toBe("media@ffsouthafrica.com");
    expect((sendTransactional.mock.calls[1][0].attachments as unknown[]).length).toBe(1);
  });
});
