import { describe, expect, it, vi } from "vitest";
import {
  htmlToPlainText,
  isYearEndReviewTitle,
  orderConfirmationEmail,
  pdfDownloadLabel,
  purchasesEmail,
  readCtaLabel,
} from "../emails";
import type { StoreOrder, StoreOrderItem } from "../types";

const order = {
  id: "11111111-1111-4111-8111-111111111111",
  reference: "ST-YEREVW",
  buyer_email: "jack@ffsouthafrica.com",
  buyer_name: "Jack Kilman",
  buyer_user_id: null,
  status: "paid",
  payment_method: "payfast",
  fulfilment_method: "none",
  subtotal_cents: 4000,
  delivery_cents: 0,
  discount_cents: 0,
  total_cents: 4000,
} as unknown as StoreOrder;

const yearEnd: StoreOrderItem = {
  id: "item-1",
  order_id: order.id,
  product_id: "3f00ea86-a269-4bd5-ae9d-fec6f91a01a6",
  variant_id: null,
  title: "Year-End Review 2026",
  variant_label: null,
  quantity: 1,
  unit_price_cents: 4000,
  purpose: "self",
  gift_recipient_email: null,
  gift_message: null,
};

const confirmationLinks = {
  library: "https://www.ffsahub.com/store/library",
  orders: "https://www.ffsahub.com/store/orders",
};

const libraryUrl = `https://www.ffsahub.com/store/library/${yearEnd.product_id}`;

describe("year-end review email CTAs", () => {
  it("recognises year-end titles and prefers a short button label", () => {
    expect(isYearEndReviewTitle("Year-End Review 2026")).toBe(true);
    expect(isYearEndReviewTitle("Year End Review")).toBe(true);
    expect(isYearEndReviewTitle("Example Review")).toBe(false);
    expect(pdfDownloadLabel("Year-End Review 2026", false)).toBe("Download the PDF");
    expect(pdfDownloadLabel("Example Print + Digital", false)).toBe("Download your PDF");
    expect(readCtaLabel("Year-End Review 2026", false)).toBe("Open your year-end review");
  });

  it("puts a full-width Open your year-end review button on a digital confirmation, with no PDF download", () => {
    const mail = orderConfirmationEmail(order, [yearEnd], {
      ...confirmationLinks,
      reads: [{ title: yearEnd.title, url: libraryUrl }],
    });
    expect(mail.subject).toBe("Your Fire & Fragrance order ST-YEREVW");
    expect(mail.html).toContain("Your year-end review is ready to read in My Library.");
    expect(mail.html).toContain("Open your year-end review");
    expect(mail.html).toContain(`href="${libraryUrl}"`);
    expect(mail.html).toContain('width="100%"');
    expect(mail.html).toContain("This opens My Library");
    expect(mail.html).toContain("You can come back and read it there any time");
    expect(mail.html).toContain("Resend my purchases");
    expect(mail.html).toContain("Open the title and read it in your browser");
    expect(mail.html).not.toContain("Download your PDF");
    expect(mail.html).not.toContain("Download the PDF");
    expect(mail.html).not.toContain("download the PDF");
    const heading = mail.html.indexOf("Thank you");
    const cta = mail.html.indexOf("Open your year-end review");
    const item = mail.html.indexOf("Year-End Review 2026");
    const access = mail.html.indexOf("How to access your purchase later");
    expect(heading).toBeGreaterThan(-1);
    expect(cta).toBeGreaterThan(heading);
    expect(item).toBeGreaterThan(cta);
    expect(access).toBeGreaterThan(item);
  });

  it("uses Download the PDF when a PDF link is included", () => {
    const raw = { title: "Year-End Review 2026", url: "https://www.ffsahub.com/store/pdf?p=prod&v=jack@ffsouthafrica.com&e=1&s=sig" };
    const mail = orderConfirmationEmail(order, [yearEnd], { ...confirmationLinks, pdfs: [raw] });
    expect(mail.html).toContain("Your year-end review is ready to download.");
    expect(mail.html).toContain("Download the PDF");
    expect(mail.html).toContain("store/pdf?p=prod");
    expect(mail.html).toContain("7 days");
    expect(mail.html).toContain("After it expires, or if you need the file again");
    expect(mail.html).toContain("If the 7-day email link has expired");
    expect(mail.html).not.toContain("Open your year-end review");
    expect(mail.html).toContain('width="100%"');
  });

  it("puts Open your year-end review on the resend-purchases email when there is no PDF", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://www.ffsahub.com");
    const signIn = "https://www.ffsahub.com/store/auth/confirm?token_hash=t&next=/store/library/prod";
    const mail = purchasesEmail(
      [{ reference: "ST-YEREVW", items: ["Year-End Review 2026"] }],
      signIn,
      undefined,
      [{ title: "Year-End Review 2026", url: signIn }]
    );
    expect(mail.html).toContain("Open your year-end review");
    expect(mail.html).toContain("token_hash=t");
    expect(mail.html).toContain("next=/store/library/prod");
    expect(mail.html).toContain("Open the title and read it in your browser");
    expect(mail.html).not.toContain("Download your PDF");
    expect(mail.html).not.toContain("download the PDF");
    vi.unstubAllEnvs();
  });

  it("shows Open your year-end review and Download the PDF together", () => {
    const raw = { title: "Year-End Review 2026", url: "https://www.ffsahub.com/store/pdf?p=prod&v=jack@ffsouthafrica.com&e=1&s=sig" };
    const mail = orderConfirmationEmail(order, [yearEnd], {
      ...confirmationLinks,
      pdfs: [raw],
      reads: [{ title: yearEnd.title, url: libraryUrl }],
    });
    expect(mail.html).toContain("Your year-end review is ready to read in My Library, and you can download the PDF.");
    expect(mail.html).toContain("Open your year-end review");
    expect(mail.html).toContain("Download the PDF");
    expect(mail.html).toContain(`href="${libraryUrl}"`);
    expect(mail.html).toContain("store/pdf?p=prod");
    expect(mail.html).toContain("7 days");
    expect(mail.html).toContain("After it expires, or if you need the file again");
    const open = mail.html.indexOf("Open your year-end review");
    const pdf = mail.html.indexOf("Download the PDF");
    const access = mail.html.indexOf("How to access your purchase later");
    expect(open).toBeGreaterThan(-1);
    expect(pdf).toBeGreaterThan(open);
    expect(access).toBeGreaterThan(pdf);
  });
});


describe("store emails include a plain-text part", () => {
  const pdfUrl = "https://www.ffsahub.com/store/pdf?p=3f00ea86-a269-4bd5-ae9d-fec6f91a01a6&v=jack%40ffsouthafrica.com";

  it("puts the year-end review CTAs and URLs in the confirmation text part", () => {
    const mail = orderConfirmationEmail(order, [yearEnd], {
      ...confirmationLinks,
      reads: [{ title: yearEnd.title, url: libraryUrl }],
      pdfs: [{ title: yearEnd.title, url: pdfUrl }],
    });
    expect(mail.text).toBe(htmlToPlainText(mail.html));
    expect(mail.text).toContain("Your year-end review is ready to read in My Library, and you can download the PDF.");
    expect(mail.text).toContain("Open your year-end review");
    expect(mail.text).toContain(libraryUrl);
    expect(mail.text).toContain("Download the PDF");
    expect(mail.text).toContain(pdfUrl);
    expect(mail.text).toContain("7 days");
    expect(mail.text).toContain("ffsahub.com/store/library");
    expect(mail.text).not.toMatch(/<[^>]+>/);
  });

  it("htmlToPlainText keeps link URLs and strips tags", () => {
    const text = htmlToPlainText('<p>Hello</p><a href="https://hub.test/a">Open your year-end review</a><br/>Thanks');
    expect(text).toContain("Hello");
    expect(text).toContain("Open your year-end review (https://hub.test/a)");
    expect(text).toContain("Thanks");
    expect(text).not.toMatch(/<[^>]+>/);
  });
});
