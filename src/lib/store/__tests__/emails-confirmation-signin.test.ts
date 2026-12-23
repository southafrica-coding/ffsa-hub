import { describe, expect, it, vi } from "vitest";
import { giftEmail, orderConfirmationEmail, purchasesEmail } from "../emails";
import { confirmationSignInLink, confirmationSignInNext } from "../confirmation-sign-in";
import type { StoreOrder, StoreOrderItem } from "../types";

const order = {
  id: "11111111-1111-4111-8111-111111111111",
  reference: "ST-AAAAAA",
  buyer_email: "buyer@example.org",
  buyer_name: "Example Buyer",
  buyer_user_id: null,
  status: "paid",
  payment_method: "payfast",
  fulfilment_method: "none",
  subtotal_cents: 35000,
  delivery_cents: 0,
  discount_cents: 0,
  total_cents: 35000,
} as unknown as StoreOrder;

function item(over: Partial<StoreOrderItem>): StoreOrderItem {
  return {
    id: "item-1",
    order_id: order.id,
    product_id: "p-yer",
    variant_id: null,
    title: "Year-End Review 2026",
    variant_label: null,
    quantity: 1,
    unit_price_cents: 35000,
    purpose: "self",
    gift_recipient_email: null,
    gift_message: null,
    ...over,
  } as StoreOrderItem;
}

const yearEnd = item({});
const cap = item({ id: "item-2", product_id: "p-cap", title: "FFSA Cap – Brown", unit_price_cents: 25000 });
const giftLine = item({ id: "item-3", purpose: "gift", gift_recipient_email: "friend@example.org" });

const SIGN_IN = "https://hub.test/store/auth/confirm?token_hash=abc123&type=magiclink&next=%2Fstore%2Flibrary%2Fp-yer";
const links = { library: "https://hub.test/store/library", orders: "https://hub.test/store/orders" };
const read = { title: "Year-End Review 2026", url: "https://hub.test/store/library/p-yer" };
const pdf = { title: "Year-End Review 2026", url: "https://hub.test/store/pdf?p=p-yer&v=buyer@example.org&e=1&s=sig" };

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
const lastIndexOfAll = (html: string, s: string) => html.split(s).length - 1;

describe("order confirmation: one-time sign-in link", () => {
  it("uses the sign-in link for the read button and Open My Library on an order with something to read", () => {
    const mail = orderConfirmationEmail(order, [yearEnd], { ...links, reads: [read], pdfs: [pdf], signInUrl: SIGN_IN });
    const all = hrefs(mail.html);
    // Read button + Open My Library button.
    expect(all.filter((h) => h === SIGN_IN)).toHaveLength(2);
    expect(all).not.toContain(read.url);
    // The typable address in Step 1 stays the plain library page, and the PDF link is unchanged.
    expect(all).toContain(links.library);
    expect(all).toContain(pdf.url);
    expect(mail.html).toContain("Open your year-end review");
    expect(mail.html).toContain("This button signs you in and works once. It expires in an hour.");
    expect(mail.text).toContain(SIGN_IN);
  });

  it("uses it for a PDF-only digital order's Open My Library button", () => {
    const mail = orderConfirmationEmail(order, [yearEnd], { ...links, pdfs: [pdf], signInUrl: SIGN_IN });
    expect(hrefs(mail.html).filter((h) => h === SIGN_IN)).toHaveLength(1);
  });

  it("falls back to the current links when no sign-in link could be made", () => {
    for (const signInUrl of [undefined, null, ""]) {
      const mail = orderConfirmationEmail(order, [yearEnd], { ...links, reads: [read], pdfs: [pdf], signInUrl });
      const all = hrefs(mail.html);
      expect(all).toContain(read.url);
      expect(all).toContain(links.library);
      expect(mail.html).not.toContain("/store/auth/confirm");
      expect(mail.html).not.toContain("This button signs you in");
      expect(mail.html).toContain("How to access your purchase later");
    }
  });

  it("leaves physical-only orders as they are, even if a link is passed", () => {
    const withLink = orderConfirmationEmail(order, [cap], { ...links, signInUrl: SIGN_IN });
    const without = orderConfirmationEmail(order, [cap], links);
    expect(withLink.html).toBe(without.html);
    expect(withLink.html).not.toContain("/store/auth/confirm");
    expect(withLink.html).not.toContain("My Library");
  });

  it("gives a gift-only order (nothing for the buyer to read) no sign-in link", () => {
    const mail = orderConfirmationEmail(order, [giftLine], { ...links, signInUrl: SIGN_IN });
    expect(mail.html).not.toContain("/store/auth/confirm");
    expect(mail.html).not.toContain("My Library");
  });

  it("never puts a sign-in link in the gift email to the recipient", () => {
    const mail = giftEmail({
      fromName: "Example Buyer",
      title: "Year-End Review 2026",
      code: "GIFT-CODE-1",
      message: "Enjoy.",
      redeemUrl: "https://hub.test/store/redeem?code=GIFT-CODE-1",
    });
    expect(mail.html).not.toContain("/store/auth/confirm");
    expect(mail.html).not.toContain("token_hash");
    expect(mail.text).not.toContain("token_hash");
  });

  it("keeps the 'Your purchases' email as it was", () => {
    const mail = purchasesEmail([{ reference: "ST-AAAAAA", items: ["Year-End Review 2026"] }], SIGN_IN, [pdf], [{ ...read, url: SIGN_IN }]);
    expect(mail.html).toContain("This link signs you in and works once. It expires in an hour.");
    expect(mail.html).toContain("This opens My Library. Sign in with this same email");
  });
});

describe("order confirmation: buttons in one column", () => {
  const cases: Array<[string, string]> = [
    ["with sign-in", orderConfirmationEmail(order, [yearEnd], { ...links, reads: [read, { ...read, title: "Other", url: "https://hub.test/store/library/p-other" }], pdfs: [pdf, { ...pdf, title: "Other" }], signInUrl: SIGN_IN }).html],
    ["without sign-in", orderConfirmationEmail(order, [yearEnd], { ...links, reads: [read], pdfs: [pdf] }).html],
  ];

  it.each(cases)("every button is full width, none inline or side by side (%s)", (_name, html) => {
    const buttons = html.match(/<a [^>]*text-transform:uppercase[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    for (const b of buttons) {
      expect(b).toContain("display:block");
      expect(b).not.toContain("inline-block");
    }
    // Each button sits alone in its own full-width table row: one <td> and one <a> per button table.
    const tables = html.match(/<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:10px 0 8px;width:100%;"><tr><td bgcolor="#?[0-9A-Fa-f]+" width="100%"[\s\S]*?<\/table>/g) ?? [];
    expect(tables).toHaveLength(buttons.length);
    for (const t of tables) {
      expect(t.match(/<td/g)).toHaveLength(1);
      expect(t.match(/<tr>/g)).toHaveLength(1);
    }
    expect(lastIndexOfAll(html, "width:auto")).toBe(0);
  });
});

describe("confirmationSignInLink", () => {
  const reads = [read];

  it("asks for a link for the buyer, landing on the one title when there is exactly one", async () => {
    const make = vi.fn(async () => SIGN_IN);
    expect(await confirmationSignInLink({ buyerEmail: "buyer@example.org", reads }, make)).toBe(SIGN_IN);
    expect(make).toHaveBeenCalledWith("buyer@example.org", "/store/library/p-yer");
  });

  it("lands on My Library when there are several titles or only a PDF", async () => {
    const make = vi.fn(async () => SIGN_IN);
    await confirmationSignInLink({ buyerEmail: "b@example.org", reads: [read, { title: "B", url: "https://hub.test/store/library/p-b" }] }, make);
    await confirmationSignInLink({ buyerEmail: "b@example.org", pdfs: [pdf] }, make);
    expect(make).toHaveBeenNthCalledWith(1, "b@example.org", "/store/library");
    expect(make).toHaveBeenNthCalledWith(2, "b@example.org", "/store/library");
    expect(confirmationSignInNext([{ title: "x", url: "not a url" }])).toBe("/store/library");
    expect(confirmationSignInNext([{ title: "x", url: "https://hub.test/elsewhere" }])).toBe("/store/library");
  });

  it("makes nothing for an order with nothing to read or download", async () => {
    const make = vi.fn(async () => SIGN_IN);
    expect(await confirmationSignInLink({ buyerEmail: "b@example.org", reads: [], pdfs: [] }, make)).toBeNull();
    expect(await confirmationSignInLink({ buyerEmail: "b@example.org" }, make)).toBeNull();
    expect(make).not.toHaveBeenCalled();
  });

  it("returns null when the maker returns null or throws, so the confirmation still sends", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await confirmationSignInLink({ buyerEmail: "b@example.org", reads }, async () => null)).toBeNull();
    expect(
      await confirmationSignInLink({ buyerEmail: "b@example.org", reads }, async () => {
        throw new Error("service key missing");
      })
    ).toBeNull();
    err.mockRestore();
  });
});
