import { afterEach, describe, expect, it, vi } from "vitest";
import { PDF_DOWNLOAD_LIMIT } from "../entitlements";
import {
  STORE_HELP_EMAIL,
  STORE_LIBRARY_DISPLAY,
  STORE_LIBRARY_PATH,
  giftEmail,
  orderConfirmationEmail,
  purchasesEmail,
} from "../emails";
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

const pdf = {
  title: "Example Print + Digital",
  url: "https://hub.test/store/pdf?p=prod&v=buyer@example.org&e=1&s=sig",
};

const confirmationLinks = {
  library: "https://hub.test/store/library",
  orders: "https://hub.test/store/orders",
};

function expectAccessLater(html: string, library: string, pdf: "included" | "none" | "maybe" = "maybe") {
  expect(html).toContain("How to access your purchase later");
  expect(html).toContain("Step 1.");
  expect(html).toContain("Go to");
  expect(html).toContain(`href="${library}">${STORE_LIBRARY_DISPLAY}</a>`);
  expect(html).toContain("sign in with this same email address");
  expect(html).toContain("We'll email you a sign-in link");
  expect(html).toContain("there's no password");
  expect(html).toContain("Step 2.");
  expect(html).toContain("Open My Library");
  expect(html).toContain("Step 3.");
  if (pdf === "included") {
    expect(html).toContain("Read online, or download the PDF (up to");
    expect(html).toContain(`up to ${PDF_DOWNLOAD_LIMIT} downloads`);
    expect(html).toContain("If the 7-day email link has expired");
    expect(html).toContain("sign in here to download again");
  } else if (pdf === "none") {
    expect(html).toContain("Open the title and read it in your browser");
    expect(html).toContain("request a new sign-in link if you need one");
    expect(html).not.toContain("download the PDF");
  } else {
    expect(html).toContain("Read online, or download the PDF where it's included");
    expect(html).toContain(`up to ${PDF_DOWNLOAD_LIMIT} downloads`);
  }
  expect(html).toContain(`mailto:${STORE_HELP_EMAIL}`);
  expect(html).toContain(STORE_HELP_EMAIL);
  expect(html).toContain("Reply to this email or write to");
  expect(library.endsWith(STORE_LIBRARY_PATH)).toBe(true);
}

describe("How to access your purchase later", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the PDF download limit at the code's value", () => {
    expect(PDF_DOWNLOAD_LIMIT).toBe(3);
  });

  it("puts the three steps, library link and help email in the confirmation", () => {
    const mail = orderConfirmationEmail(order, [selfBundle], { ...confirmationLinks, pdfs: [pdf] });
    expectAccessLater(mail.html, confirmationLinks.library, "included");
  });

  it("puts the PDF button near the top of the confirmation, before the items and the access section", () => {
    const mail = orderConfirmationEmail(order, [selfBundle], { ...confirmationLinks, pdfs: [pdf] });
    const html = mail.html;
    const heading = html.indexOf("Thank you");
    const pdfBtn = html.indexOf("Download your PDF");
    const item = html.indexOf("Example Print + Digital");
    const access = html.indexOf("How to access your purchase later");
    expect(heading).toBeGreaterThan(-1);
    expect(pdfBtn).toBeGreaterThan(heading);
    expect(item).toBeGreaterThan(pdfBtn);
    expect(access).toBeGreaterThan(item);
    expect(html).toContain("store/pdf?p=prod");
  });

  it("applies the same section to gift and resend-purchases, which share the helper", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hub.test");
    const library = "https://hub.test/store/library";

    const gift = giftEmail({
      fromName: "Example Buyer",
      title: "Example Print + Digital",
      code: "GIFT-CODE-1",
      message: "Enjoy this.",
      redeemUrl: "https://hub.test/store/redeem?code=GIFT-CODE-1",
    });
    expectAccessLater(gift.html, library);
    expect(gift.html).toContain("Claim your gift");
    expect(gift.html).toContain("https://hub.test/store/redeem?code=GIFT-CODE-1");

    const resend = purchasesEmail(
      [{ reference: "ST-AAAAAA", items: ["Example Print + Digital"] }],
      "https://hub.test/store/auth/confirm?token_hash=t",
      [pdf]
    );
    expectAccessLater(resend.html, library, "included");
    expect(resend.html).toContain("https://hub.test/store/auth/confirm?token_hash=t");
    expect(resend.html).toContain("This link signs you in and works once");
  });

  it("puts the PDF button near the top of the resend-purchases email", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hub.test");
    const mail = purchasesEmail(
      [{ reference: "ST-AAAAAA", items: ["Example Print + Digital"] }],
      "https://hub.test/store/auth/confirm?token_hash=t",
      [pdf]
    );
    const html = mail.html;
    const heading = html.indexOf("Everything you");
    const pdfBtn = html.indexOf("Download your PDF");
    const item = html.indexOf("Example Print + Digital");
    const access = html.indexOf("How to access your purchase later");
    expect(heading).toBeGreaterThan(-1);
    expect(pdfBtn).toBeGreaterThan(heading);
    expect(item).toBeGreaterThan(pdfBtn);
    expect(access).toBeGreaterThan(item);
  });

  it("escapes user-supplied values and unusual library URLs in the HTML", () => {
    const nasty = {
      ...selfBundle,
      title: `Review <script>alert(1)</script> & "quotes"`,
    };
    const library = `https://hub.test/store/library?next="><script>alert(1)</script>`;
    const mail = orderConfirmationEmail(order, [nasty], {
      library,
      orders: "https://hub.test/store/orders?x=\"oops\"",
      reads: [{ title: nasty.title, url: "https://hub.test/store/library/p" }],
    });
    expect(mail.html).not.toContain("<script>alert(1)</script>");
    expect(mail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mail.html).toContain("&amp; &quot;quotes&quot;");
    expect(mail.html).toContain(`href="https://hub.test/store/library?next=&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"`);

    const gift = giftEmail({
      fromName: `Sam <script>`,
      title: `A title & more`,
      code: `X<>Y`,
      message: `Hello <b>there</b>`,
      redeemUrl: `https://hub.test/store/redeem?code="bad"`,
    });
    expect(gift.html).not.toContain("<script>");
    expect(gift.html).toContain("Sam &lt;script&gt;");
    expect(gift.html).toContain("A title &amp; more");
    expect(gift.html).toContain("X&lt;&gt;Y");
    expect(gift.html).toContain("Hello &lt;b&gt;there&lt;/b&gt;");
    expect(gift.html).toContain(`href="https://hub.test/store/redeem?code=&quot;bad&quot;"`);
  });
});
