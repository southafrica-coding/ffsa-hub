import { describe, expect, it } from "vitest";
import { mediaNoticeEmail, sastDateTime } from "../emails";
import type { StoreOrder, StoreOrderItem } from "../types";

const order: StoreOrder = {
  id: "o1",
  reference: "ST-7K3Q9P",
  buyer_email: "thandi@example.org",
  buyer_name: "Thandi <b>Example</b>",
  buyer_phone: "+27 82 000 0000",
  buyer_user_id: null,
  status: "paid",
  payment_method: "payfast",
  subtotal_cents: 60000,
  delivery_cents: 9500,
  discount_cents: 6000,
  coupon_id: "c1",
  total_cents: 63500,
  fulfilment_method: "delivery",
  delivery_address: { line1: "1 Test St", line2: "Unit <2>", city: "Potchefstroom", province: "North West", postal_code: "2531" },
  provider_payment_id: null,
  eft_proof_path: null,
  paid_at: "2026-11-27T14:40:00Z",
  created_at: "2026-11-27T14:30:00Z",
};

const item = (o: Partial<StoreOrderItem>): StoreOrderItem => ({
  id: "i", order_id: "o1", product_id: "p", variant_id: null, title: "Year-End Review", variant_label: null, quantity: 1,
  unit_price_cents: 35000, purpose: "self", gift_recipient_email: null, gift_message: null, ...o,
});
const items = [item({}), item({ id: "i2", title: "Tee & Co", variant_label: "M", quantity: 2, unit_price_cents: 12500 })];

/** Visible text, tags stripped and entities decoded, for structural checks. */
const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&bull;/g, "•").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("mediaNoticeEmail (Shopify-style)", () => {
  const mail = mediaNoticeEmail(order, items, "https://hub.test/store/admin/orders/o1", undefined, { couponCode: "YEAREND10" });
  const t = text(mail.html);

  it("subject is 'Store: ST-XXXXXX paid · <Buyer Name>'", () => {
    expect(mail.subject).toBe("Store: ST-7K3Q9P paid · Thandi <b>Example</b>");
  });

  it("escapes every buyer-supplied string in the HTML", () => {
    expect(mail.html).not.toContain("<b>Example</b>");
    expect(mail.html).toContain("Thandi &lt;b&gt;Example&lt;/b&gt;");
    expect(mail.html).toContain("Unit &lt;2&gt;");
    expect(mail.html).toContain("Tee &amp; Co (M)");
  });

  it("shows the customer, contact and paid date in SAST", () => {
    expect(t).toContain("thandi@example.org · +27 82 000 0000");
    expect(t).toContain(`Paid ${sastDateTime(order.paid_at)}`);
    expect(sastDateTime(order.paid_at)).toBe("27 Nov 2026, 16:40");
  });

  it("lists lines with qty, unit price and line total in order", () => {
    // Phone layout: the item with "qty × unit price" under it, the line total on the right.
    expect(t).toMatch(/Year-End Review 1 × R 350 R 350 Tee & Co \(M\) 2 × R 125 R 250 /);
  });

  it("totals: subtotal, delivery, discount with coupon code, total", () => {
    expect(t).toMatch(/Subtotal R 600 Delivery R 95 Discount \(YEAREND10\) − R 60 Total R 635/);
  });

  it("includes the delivery address", () => {
    expect(t).toMatch(/Deliver to Thandi <b>Example<\/b> 1 Test St Unit <2> Potchefstroom 2531 North West/);
    expect(t).toContain("Open the order");
  });

  it("falls back to the created date when unpaid, and drops address/discount/delivery when absent", () => {
    const m = mediaNoticeEmail({ ...order, paid_at: null, fulfilment_method: "none", delivery_cents: 0, delivery_address: null, discount_cents: 0, coupon_id: null, total_cents: 60000 }, items, "https://hub.test/x");
    const tt = text(m.html);
    expect(tt).toContain(`Placed (not paid yet) ${sastDateTime(order.created_at)}`);
    expect(tt).not.toContain("Deliver to");
    expect(tt).not.toContain("Discount");
    expect(tt).not.toMatch(/Delivery R/);
    expect(tt).toContain("Digital only");
  });

  it("falls back gracefully when the name is missing", () => {
    expect(mediaNoticeEmail({ ...order, buyer_name: "  " }, items, "u").subject).toBe("Store: ST-7K3Q9P paid · thandi@example.org");
    expect(mediaNoticeEmail({ ...order, buyer_name: "", buyer_email: "" }, items, "u").subject).toBe("Store: ST-7K3Q9P paid");
    expect(text(mediaNoticeEmail({ ...order, buyer_name: "" }, items, "u").html)).toContain("No name given");
  });

  it("keeps the subject on one line", () => {
    expect(mediaNoticeEmail({ ...order, buyer_name: "Evil\r\nBcc: x@y.z" }, items, "u").subject).toBe("Store: ST-7K3Q9P paid · Evil Bcc: x@y.z");
  });

  it("uses a generic discount label without a coupon code, and keeps the stock note", () => {
    const m = mediaNoticeEmail(order, items, "u", "Check stock");
    expect(text(m.html)).toMatch(/Coupon discount − R 60/);
    expect(text(m.html)).toContain("Check this Check stock");
  });

  it("body structure snapshot", () => {
    const start = t.indexOf("• Store");
    expect(t.slice(start, t.indexOf("Open the order") + "Open the order".length).trim()).toMatchInlineSnapshot(`"• Store · Order ST-7K3Q9P Thandi <b>Example</b> paid for order ST-7K3Q9P Customer Thandi <b>Example</b> Paid 27 Nov 2026, 16:40 Paid by Card (PayFast) thandi@example.org · +27 82 000 0000 Year-End Review 1 × R 350 R 350 Tee & Co (M) 2 × R 125 R 250 Subtotal R 600 Delivery R 95 Discount (YEAREND10) − R 60 Total R 635 Fulfilment Delivery Deliver to Thandi <b>Example</b> 1 Test St Unit <2> Potchefstroom 2531 North West Open the order"`);
  });
});
