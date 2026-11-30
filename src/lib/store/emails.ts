// ============================================================
// Store — emails
// ============================================================
// HTML built on the canonical FFSA chrome (ffsa-chrome.ts), sent through
// sendTransactional (suppression-aware + ledgered). Nothing leaves unless
// STORE_EMAILS_ENABLED=1: until then each email is logged by subject only
// (no addresses, no links) and reported as skipped.
// ============================================================

import { FE, feButton, feCoords, feDivider, feEsc, feEyebrow, feHeading, feList, feNotice, feParagraph, ffsaEmailDocument } from "@/lib/email/ffsa-chrome";
import { formatZar } from "./money";
import { PDF_DOWNLOAD_LIMIT } from "./entitlements";
import { appUrl, storeEmailsEnabled } from "./flags";
import { fulfilmentLabel } from "./settle";
import type { FulfilmentStatus, StoreOrder, StoreOrderItem } from "./types";

/** Public Store routes used in buyer emails. Built with appUrl(). */
export const STORE_LIBRARY_PATH = "/store/library";
export const STORE_HELP_EMAIL = "media@ffsouthafrica.com";

export type StoreEmail = { to: string; subject: string; html: string; text?: string; category: string; sourceId?: string | null };

export type StoreEmailSender = (email: StoreEmail) => Promise<{ ok: boolean; skipped?: boolean; error?: string }>;

/** Default sender: flag-guarded sendTransactional. */
export const sendStoreEmail: StoreEmailSender = async (email) => {
  if (!storeEmailsEnabled()) {
    console.info(`[store/email] not sent (STORE_EMAILS_ENABLED is off): ${email.category}`);
    return { ok: true, skipped: true };
  }
  const { sendTransactional } = await import("@/lib/email/send-transactional");
  const res = await sendTransactional({
    to: email.to,
    subject: email.subject,
    html: email.html,
    text: email.text ?? htmlToPlainText(email.html),
    category: email.category,
    sourceType: "store_order",
    sourceId: email.sourceId ?? null,
    reason: "Fire & Fragrance Store",
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
};

/** Where Media's notices go. Comma-separated; blank = no notice. */
export function mediaNotifyAddresses(): string[] {
  return (process.env.STORE_MEDIA_NOTIFY_EMAIL ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.includes("@"));
}

function doc(preview: string, body: string) {
  return ffsaEmailDocument({ previewText: preview, bodyHtml: body });
}

/** Plain-text sibling of a Store HTML email. Links keep their URLs. */
export function htmlToPlainText(html: string): string {
  const decoded = (s: string) =>
    s
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&rarr;/gi, "->")
      .replace(/&bull;/gi, "-")
      .replace(/&middot;/gi, "-")
      .replace(/&#10022;/gi, "*")
      .replace(/&#\d+;/g, " ");
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<div[^>]*display:\s*none[\s\S]*?<\/div>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|table|section|article)>/gi, "\n")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const text = decoded(label.replace(/<[^>]+>/g, "")).trim();
      const url = decoded(href);
      if (!text || text === url) return url;
      return `${text} (${url})`;
    })
    .replace(/<[^>]+>/g, "");
  return decoded(stripped)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function mail(subject: string, html: string) {
  return { subject, html, text: htmlToPlainText(html) };
}


function itemLine(i: Pick<StoreOrderItem, "title" | "variant_label" | "quantity" | "purpose" | "gift_recipient_email">) {
  // Plain text: feList escapes.
  const what = `${i.title}${i.variant_label ? ` (${i.variant_label})` : ""}`;
  if (i.purpose === "gift") return `${what}, a gift for ${i.gift_recipient_email}`;
  if (i.purpose === "code_pack") return `${what}, a pack of ${i.quantity} codes`;
  return i.quantity > 1 ? `${what} × ${i.quantity}` : what;
}

export type EmailPdfLink = { title: string; url: string };
export type EmailReadLink = { title: string; url: string };

/** Titles like "Year-End Review 2026" or "Year End Review". */
export function isYearEndReviewTitle(title: string): boolean {
  return /year[-\s]?end\s+review/i.test(title);
}

export function pdfDownloadLabel(title: string, many: boolean): string {
  if (isYearEndReviewTitle(title)) return many ? `Download the PDF — ${title}` : "Download the PDF";
  return many ? `Download your PDF — ${title}` : "Download your PDF";
}

export function readCtaLabel(title: string, many: boolean): string {
  if (isYearEndReviewTitle(title)) return "Open your year-end review";
  return many ? `Open ${title}` : `Open your ${title}`;
}

function pdfButtons(pdfs: EmailPdfLink[] | undefined): string {
  if (!pdfs?.length) return "";
  const many = pdfs.length > 1;
  return [
    ...pdfs.map((p) => feButton(p.url, pdfDownloadLabel(p.title, many), "filled", { block: true })),
    feParagraph(
      `This download link lasts 7 days and doesn't need you to sign in. It counts as one of your ${PDF_DOWNLOAD_LIMIT} PDF downloads. After it expires, or if you need the file again, sign in to My Library with this same email.`
    ),
  ].join("");
}

function readButtons(reads: EmailReadLink[] | undefined): string {
  if (!reads?.length) return "";
  const many = reads.length > 1;
  return [
    ...reads.map((r) => feButton(r.url, readCtaLabel(r.title, many), "filled", { block: true })),
    feParagraph(
      "This opens My Library. Sign in with this same email — we'll send a sign-in link; there's no password. You can come back and read it there any time, or use Resend my purchases on that page if you need this email again."
    ),
  ].join("");
}

function readyParagraph(items: Array<Pick<StoreOrderItem, "title" | "purpose">>, hasPdf: boolean, hasRead: boolean): string {
  if (!hasPdf && !hasRead) return "";
  const yearEnd = items.some((i) => i.purpose === "self" && isYearEndReviewTitle(i.title));
  if (yearEnd && hasPdf && hasRead) return feParagraph("Your year-end review is ready to read in My Library, and you can download the PDF.");
  if (yearEnd && hasPdf) return feParagraph("Your year-end review is ready to download.");
  if (yearEnd) return feParagraph("Your year-end review is ready to read in My Library.");
  if (hasRead) return feParagraph("Your purchase is ready to read in My Library.");
  return "";
}


function libraryUrl(explicit?: { library?: string }): string {
  return explicit?.library ?? `${appUrl()}${STORE_LIBRARY_PATH}`;
}

/** Typable public address for My Library, shown in buyer emails. */
export const STORE_LIBRARY_DISPLAY = "ffsahub.com/store/library";

/**
 * Shared "How to access your purchase later" block. Used by the order
 * confirmation, gift, and resend-purchases emails. The library URL defaults
 * to appUrl() + /store/library; confirmation passes the same library link
 * already given to the buyer. Step 1's visible text is always the public
 * ffsahub.com/store/library address.
 */
export function accessLaterSection(urls?: { library?: string; includesPdf?: boolean }): string {
  const library = libraryUrl(urls);
  const includesPdf = urls?.includesPdf;
  const step3 =
    includesPdf === true
      ? `<strong>Step 3.</strong> Read online, or download the PDF (up to ${PDF_DOWNLOAD_LIMIT} downloads). If the 7-day email link has expired, sign in here to download again.`
      : includesPdf === false
        ? `<strong>Step 3.</strong> Open the title and read it in your browser. You can come back any time — request a new sign-in link if you need one.`
        : `<strong>Step 3.</strong> Read online, or download the PDF where it's included (up to ${PDF_DOWNLOAD_LIMIT} downloads).`;
  return [
    feDivider(),
    feEyebrow("How to access your purchase later"),
    feParagraph(
      `<strong>Step 1.</strong> Go to <a href="${feEsc(library)}">${feEsc(STORE_LIBRARY_DISPLAY)}</a> and sign in with this same email address. We'll email you a sign-in link; there's no password.`
    ),
    feParagraph("<strong>Step 2.</strong> Open My Library."),
    feParagraph(step3),
    feButton(library, "Open My Library"),
    feParagraph(
      `Need help? Reply to this email or write to <a href="mailto:${feEsc(STORE_HELP_EMAIL)}">${feEsc(STORE_HELP_EMAIL)}</a>.`
    ),
  ].join("");
}

/** Subtotal / delivery / coupon / total rows, for orders that were delivered or carry a fee. */
function orderTotals(order: StoreOrder): Array<{ label: string; value: string; strong?: boolean }> {
  const discount = order.discount_cents ?? 0;
  return [
    { label: "Subtotal", value: formatZar(order.subtotal_cents ?? 0) },
    { label: "Delivery", value: formatZar(order.delivery_cents ?? 0) },
    ...(discount > 0 ? [{ label: "Coupon discount", value: `− ${formatZar(discount)}` }] : []),
    { label: "Total", value: formatZar(order.total_cents), strong: true },
  ];
}

/** The buyer's "where it's going" notice: address, phone, and what delivery cost. */
function deliveryNotice(order: StoreOrder): string {
  const lines = addressLines(order.delivery_address);
  const fee = order.delivery_cents ?? 0;
  const parts = [
    ...lines.map(feEsc),
    order.buyer_phone ? `Phone: ${feEsc(order.buyer_phone)}` : "",
    fee > 0 ? `Delivery: ${feEsc(formatZar(fee))}` : "Delivery: free",
  ].filter(Boolean);
  return feNotice("Delivery", `We'll email you when it's on its way. We're sending it to:<br>${parts.join("<br>")}`);
}

export function orderConfirmationEmail(order: StoreOrder, items: StoreOrderItem[], links: { library: string; orders: string; pdfs?: EmailPdfLink[]; reads?: EmailReadLink[] }) {
  const readable = items.some((i) => i.purpose === "self");
  const packs = items.some((i) => i.purpose === "code_pack");
  const hasPdf = Boolean(links.pdfs?.length);
  const hasRead = Boolean(links.reads?.length);
  const body = [
    feEyebrow(`Order ${order.reference}`),
    feHeading("Thank you. It's yours."),
    feParagraph(
      order.payment_method === "free"
        ? "Your code covered the whole order, so there was nothing to pay."
        : (order.discount_cents ?? 0) > 0
          ? `We've received ${formatZar(order.total_cents)} for your order, with ${formatZar(order.discount_cents)} off from your code.`
          : `We've received ${formatZar(order.total_cents)} for your order.`
    ),
    readyParagraph(items, hasPdf, hasRead),
    readButtons(links.reads),
    pdfButtons(links.pdfs),
    feList(items.map(itemLine)),
    packs ? feParagraph(`Your pack codes are on <a href="${feEsc(links.orders)}">your orders page</a>. Hand one to each reader.`) : "",
    order.fulfilment_method === "collect" ? feNotice("Collect at base", "We'll email you when your order is ready to collect. Collect it from reception at the base.") : "",
    order.fulfilment_method === "delivery" ? deliveryNotice(order) : "",
    order.fulfilment_method === "delivery" ? totalsTable(orderTotals(order)) : "",
    readable ? accessLaterSection({ library: links.library, includesPdf: hasPdf ? true : hasRead ? false : undefined }) : "",
  ].join("");
  return mail(`Your Fire & Fragrance order ${order.reference}`, doc("Your order is confirmed", body));
}

export function eftInstructionsEmail(order: StoreOrder, bank: EftDetails, thanksUrl: string) {
  const body = [
    feEyebrow(`Order ${order.reference}`),
    feHeading("Pay by EFT"),
    feParagraph("Your order is held. Pay the amount below with the reference exactly as shown, and we'll confirm it once it reflects."),
    feCoords([
      { label: "Amount", value: formatZar(order.total_cents) },
      ...(order.fulfilment_method === "delivery" ? [{ label: "Includes delivery", value: formatZar(order.delivery_cents ?? 0) }] : []),
      { label: "Reference", value: order.reference },
      { label: "Bank", value: bank.bank },
      { label: "Account name", value: bank.accountName },
      { label: "Account number", value: bank.accountNumber },
      { label: "Branch code", value: bank.branchCode },
    ]),
    feButton(thanksUrl, "See your order"),
  ].join("");
  return mail(`Pay for order ${order.reference} by EFT`, doc("EFT details for your order", body));
}

export function giftEmail(input: { fromName: string; title: string; code: string; message: string | null; redeemUrl: string }) {
  const body = [
    feEyebrow("A gift for you"),
    feHeading(`${input.fromName} sent you ${input.title}`),
    input.message ? feNotice("Their note", feEsc(input.message)) : "",
    feParagraph(`Your gift code is <strong>${feEsc(input.code)}</strong>.`),
    feButton(input.redeemUrl, "Claim your gift"),
    feParagraph("You'll read it in your browser. There's nothing to install."),
    accessLaterSection(),
  ].join("");
  return mail(`${input.fromName} sent you ${input.title}`, doc("A gift from Fire & Fragrance", body));
}

export function fulfilmentEmail(order: Pick<StoreOrder, "reference">, status: FulfilmentStatus, tracking: string | null, ordersUrl: string) {
  const lines: Record<FulfilmentStatus, string> = {
    preorder: "Your preorder is in. We'll email you when your order is ready to collect.",
    to_pack: "We're packing your order now.",
    ready_to_collect: "Your order is ready to collect. Pick it up from reception at the base in Potchefstroom.",
    shipped: "Your order is on its way.",
    collected: "You've collected your order. Enjoy it.",
    delivered: "Your order has been delivered.",
  };
  const body = [
    feEyebrow(`Order ${order.reference}`),
    feHeading(fulfilmentLabel(status)),
    feParagraph(lines[status]),
    tracking ? feNotice("Tracking", feEsc(tracking)) : "",
    feButton(ordersUrl, "See your order"),
  ].join("");
  return mail(`Order ${order.reference}: ${fulfilmentLabel(status).toLowerCase()}`, doc(lines[status], body));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "27 Nov 2026, 16:40" in SAST (UTC+2 all year, no DST). Fixed format, so
 *  it doesn't drift with the runtime's ICU data. Blank when missing or unparseable. */
export function sastDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const d = new Date(t + 2 * 3_600_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** One-line, header-safe text for a subject (no CR/LF, collapsed spaces). */
function subjectText(s: string | null | undefined): string {
  return String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 80);
}

const cell = (html: string, align: "left" | "right" = "left", extra = "") =>
  `<td valign="top" align="${align}" style="padding:10px 12px;border-bottom:1px solid ${FE.LINE};font-family:Arial,sans-serif;font-size:14px;color:${FE.BONE};text-align:${align};${extra}">${html}</td>`;

/** Order lines as a Shopify-style table: item, qty, unit price, line total. All text escaped. */
function orderLinesTable(items: StoreOrderItem[]): string {
  const head = `<tr>${["Item", "Qty", "Price", "Total"]
    .map((h, i) => cell(feEsc(h), i === 0 ? "left" : "right", `font-size:10px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:${FE.YELLOW};`))
    .join("")}</tr>`;
  const rows = items
    .map((i) => {
      const unit = i.unit_price_cents ?? 0;
      // Qty has its own column, so self lines drop itemLine's "× n".
      const label = i.purpose === "self" ? `${i.title}${i.variant_label ? ` (${i.variant_label})` : ""}` : itemLine(i);
      return `<tr>${cell(feEsc(label))}${cell(String(i.quantity), "right")}${cell(feEsc(formatZar(unit)), "right")}${cell(feEsc(formatZar(unit * i.quantity)), "right", `color:${FE.WHITE};`)}</tr>`;
    })
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="${FE.SURFACE}" style="margin:4px 0 14px;border:1px solid ${FE.LINE};background:${FE.SURFACE};">${head}${rows}</table>`;
}

/** Subtotal / delivery / discount / total, right-aligned like a receipt. */
function totalsTable(rows: Array<{ label: string; value: string; strong?: boolean }>): string {
  const body = rows
    .map((r) => {
      const strong = r.strong ? `color:${FE.WHITE};font-weight:700;` : "";
      return `<tr>${cell(feEsc(r.label), "left", strong)}${cell(feEsc(r.value), "right", strong)}</tr>`;
    })
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 18px;">${body}</table>`;
}

/** A delivery address as display lines (plain text; escape before use). */
export function addressLines(a: StoreOrder["delivery_address"]): string[] {
  if (!a) return [];
  return [a.line1, a.line2, a.suburb, [a.city, a.postal_code].filter(Boolean).join(" "), a.province].map((s) => (s ?? "").trim()).filter(Boolean);
}

/**
 * Media's notice of a paid order, laid out like a Shopify order email:
 * customer, when, lines with prices, totals, where it goes.
 * Subject: "Store: ST-XXXXXX paid · <Buyer Name>" (falls back to the email,
 * then to just "Store: ST-XXXXXX paid").
 */
export function mediaNoticeEmail(
  order: StoreOrder,
  items: StoreOrderItem[],
  adminUrl: string,
  extra?: string,
  more: { couponCode?: string | null } = {}
) {
  const name = subjectText(order.buyer_name);
  const who = name || subjectText(order.buyer_email);
  const discount = order.discount_cents ?? 0;
  const when = order.paid_at
    ? { label: "Paid", value: sastDateTime(order.paid_at) }
    : { label: "Placed (not paid yet)", value: sastDateTime(order.created_at) };
  const address = order.fulfilment_method === "delivery" ? addressLines(order.delivery_address) : [];
  const contact = [
    order.buyer_email ? `<a href="mailto:${feEsc(order.buyer_email)}" style="color:${FE.YELLOW};">${feEsc(order.buyer_email)}</a>` : "",
    order.buyer_phone ? feEsc(order.buyer_phone) : "",
  ].filter(Boolean);

  const body = [
    feEyebrow(`Store · Order ${order.reference}`),
    feHeading(name ? `${name} paid for order ${order.reference}` : `New paid order ${order.reference}`),
    feCoords([
      { label: "Customer", value: name || "No name given" },
      { label: when.label, value: when.value || "Unknown" },
      { label: "Paid by", value: paymentMethodLabel(order.payment_method) },
    ]),
    contact.length ? feParagraph(contact.join(" · ")) : "",
    orderLinesTable(items),
    totalsTable([
      { label: "Subtotal", value: formatZar(order.subtotal_cents ?? 0) },
      ...(order.fulfilment_method === "delivery" || (order.delivery_cents ?? 0) > 0 ? [{ label: "Delivery", value: formatZar(order.delivery_cents ?? 0) }] : []),
      ...(discount > 0 ? [{ label: more.couponCode ? `Discount (${more.couponCode})` : "Coupon discount", value: `− ${formatZar(discount)}` }] : []),
      { label: "Total", value: formatZar(order.total_cents), strong: true },
    ]),
    feCoords([{ label: "Fulfilment", value: order.fulfilment_method === "none" ? "Digital only" : order.fulfilment_method === "collect" ? "Collect at base" : "Delivery" }]),
    address.length ? feNotice("Deliver to", [name, ...address].filter(Boolean).map(feEsc).join("<br>")) : "",
    extra ? feNotice("Check this", feEsc(extra)) : "",
    feButton(adminUrl, "Open the order"),
  ].join("");
  return mail(
    who ? `Store: ${order.reference} paid · ${who}` : `Store: ${order.reference} paid`,
    doc(`${order.reference} · ${formatZar(order.total_cents)}${name ? ` · ${name}` : ""}`, body)
  );
}

export function purchasesEmail(orders: Array<{ reference: string; items: string[] }>, signInUrl: string, pdfs?: EmailPdfLink[], reads?: EmailReadLink[]) {
  const hasPdf = Boolean(pdfs?.length);
  const body = [
    feEyebrow("Your purchases"),
    feHeading("Everything you've bought"),
    readButtons(reads),
    pdfButtons(pdfs),
    ...orders.map((o) => feEyebrow(`Order ${o.reference}`) + feList(o.items)),
    feButton(signInUrl, "Open My Library", "filled", { block: true }),
    feParagraph("This link signs you in and works once. It expires in an hour."),
    accessLaterSection({ includesPdf: hasPdf ? true : reads?.length ? false : undefined }),
  ].join("");
  return mail("Your Fire & Fragrance purchases", doc("Your purchases and a sign-in link", body));
}

export function signInEmail(signInUrl: string) {
  const body = [
    feEyebrow("Store"),
    feHeading("Sign in to My Library"),
    feButton(signInUrl, "Sign in"),
    feParagraph("This link works once and expires in an hour. If you didn't ask for it, ignore this email."),
  ].join("");
  return mail("Your sign-in link for My Library", doc("Sign in to My Library", body));
}

/** How an order was paid, in words. */
export function paymentMethodLabel(m: StoreOrder["payment_method"]): string {
  return m === "eft" ? "EFT" : m === "stripe" ? "International card (Stripe)" : m === "free" ? "Coupon, nothing to pay" : "Card (PayFast)";
}

export type EftDetails = { bank: string; accountName: string; accountNumber: string; branchCode: string };

/** Bank details for EFT orders, from env. Null when they aren't set (EFT then stays off). */
export function eftDetails(): EftDetails | null {
  const bank = process.env.STORE_EFT_BANK?.trim();
  const accountName = process.env.STORE_EFT_ACCOUNT_NAME?.trim();
  const accountNumber = process.env.STORE_EFT_ACCOUNT_NUMBER?.trim();
  const branchCode = process.env.STORE_EFT_BRANCH_CODE?.trim();
  if (!bank || !accountName || !accountNumber || !branchCode) return null;
  return { bank, accountName, accountNumber, branchCode };
}
