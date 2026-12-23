import { describe, expect, it } from "vitest";
import { orderConfirmationEmail, purchasesEmail } from "../emails";
import type { StoreOrder, StoreOrderItem } from "../types";

const order = {
  id: "11111111-1111-4111-8111-111111111111",
  reference: "ST-AAAAAA",
  buyer_email: "buyer@example.org",
  buyer_name: "Example Buyer",
  buyer_user_id: null,
  status: "paid",
  payment_method: "eft",
  fulfilment_method: "none",
  subtotal_cents: 35000,
  delivery_cents: 0,
  discount_cents: 0,
  total_cents: 35000,
} as unknown as StoreOrder;

const selfBundle: StoreOrderItem = {
  id: "item-1",
  order_id: order.id,
  product_id: "00000000-0000-4000-8000-000000000003",
  variant_id: null,
  title: "Example Print + Digital",
  variant_label: null,
  quantity: 1,
  unit_price_cents: 35000,
  purpose: "self",
  gift_recipient_email: null,
  gift_message: null,
};

const selfTee: StoreOrderItem = { ...selfBundle, id: "item-2", product_id: "tee", title: "Example Tee", purpose: "self", unit_price_cents: 25000 };

describe("Download your PDF in Store emails", () => {
  const pdf = { title: "Example Print + Digital", url: "https://hub.test/store/pdf?p=prod&v=buyer@example.org&e=1&s=sig" };

  it("confirmation includes the button only when a PDF link is passed", () => {
    const withPdf = orderConfirmationEmail(order, [selfBundle], { library: "https://hub.test/store/library", orders: "https://hub.test/store/orders", pdfs: [pdf] });
    expect(withPdf.html).toContain("Download your PDF");
    expect(withPdf.html).toContain("store/pdf?p=prod");
    expect(withPdf.html).toContain("v=buyer@example.org");
    expect(withPdf.html).toContain("7 days");
    expect(withPdf.html).toContain("Open My Library");

    // A physical-only order (a tee) has nothing in My Library: no PDF button,
    // no library steps (10 Dec 2026).
    const without = orderConfirmationEmail(order, [selfTee], { library: "https://hub.test/store/library", orders: "https://hub.test/store/orders" });
    expect(without.html).not.toContain("Download your PDF");
    expect(without.html).not.toContain("Open My Library");
  });

  it("names each product when there is more than one PDF", () => {
    const mail = orderConfirmationEmail(order, [selfBundle], {
      library: "https://hub.test/store/library",
      orders: "https://hub.test/store/orders",
      pdfs: [pdf, { title: "Year-End Review", url: "https://hub.test/store/pdf?p=other&v=buyer@example.org&e=1&s=sig2" }],
    });
    expect(mail.html).toContain("Download your PDF — Example Print + Digital");
    expect(mail.html).toContain("Download the PDF — Year-End Review");
  });

  it("resend-purchases includes the button only for PDF items, and never attaches a file", () => {
    const withPdf = purchasesEmail([{ reference: "ST-AAAAAA", items: ["Example Print + Digital"] }], "https://hub.test/signin", [pdf]);
    expect(withPdf.html).toContain("Download your PDF");
    expect(withPdf.html).toContain("store/pdf?p=prod");
    expect(withPdf.html).toContain("v=buyer@example.org");
    expect(withPdf.html).toContain("7 days");
    expect(withPdf.html).toContain("Open My Library");
    expect(withPdf.html.toLowerCase()).not.toContain("attachment");

    const without = purchasesEmail([{ reference: "ST-AAAAAA", items: ["Example Tee"] }], "https://hub.test/signin");
    expect(without.html).not.toContain("Download your PDF");
  });
});
