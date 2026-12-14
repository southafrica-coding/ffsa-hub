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
import { PRINTED_COLLECT_PLACE, PRINTED_OPENS_LINE } from "./printed-edition";
import { fulfilmentLabel } from "./settle";
import type { FulfilmentStatus, StoreOrder, StoreOrderItem } from "./types";

/** Public Store routes used in buyer emails. Built with appUrl(). */
export const STORE_LIBRARY_PATH = "/store/library";
export const STORE_HELP_EMAIL = "media@ffsouthafrica.com";
/**
 * Reply-To on every Store email. media@ is the Store's only inbox (Jack,
 * 10 Dec 2026): a buyer pressing Reply reaches the Media team's Google
 * Workspace mailbox directly, never a Hub address or another team.
 */
export const STORE_REPLY_TO = STORE_HELP_EMAIL;

export type StoreEmailAttachment = { filename: string; content: Buffer; contentType?: string };

export type StoreEmail = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  category: string;
  sourceId?: string | null;
  attachments?: StoreEmailAttachment[];
  /** Sender override; defaults to sendTransactional's (Fire & Fragrance SA, RESEND_FROM_EMAIL or noreply@ffsahub.com). */
  fromName?: string;
  fromEmail?: string;
};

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
    replyTo: STORE_REPLY_TO,
    ...(email.fromName ? { fromName: email.fromName } : {}),
    ...(email.fromEmail ? { fromEmail: email.fromEmail } : {}),
    ...(email.attachments?.length ? { attachments: email.attachments } : {}),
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
    .replace(/<\/td>/gi, "  ")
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

function readButtons(reads: EmailReadLink[] | undefined, signedIn = false): string {
  if (!reads?.length) return "";
  const many = reads.length > 1;
  return [
    ...reads.map((r) => feButton(r.url, readCtaLabel(r.title, many), "filled", { block: true })),
    feParagraph(
      signedIn
        ? "This signs you in and opens My Library, with no password. The button works once and expires in an hour. After that, sign in to My Library with this same email and we'll send a new link. You can come back and read it there any time."
        : "This opens My Library. Sign in with this same email — we'll send a sign-in link; there's no password. You can come back and read it there any time, or use Resend my purchases on that page if you need this email again."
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
 * ffsahub.com/store/library address. When signInUrl is given (order
 * confirmation only) the "Open My Library" button uses that one-time link;
 * the typable address in Step 1 stays the plain library page.
 */
export function accessLaterSection(urls?: { library?: string; includesPdf?: boolean; signInUrl?: string | null }): string {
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
    // Full width like every other button in the Store emails: one column.
    feButton(urls?.signInUrl || library, "Open My Library", "filled", { block: true }),
    urls?.signInUrl ? feParagraph("This button signs you in and works once. It expires in an hour. Later, use the steps above.") : "",
    feParagraph(
      `Need help? Reply to this email or write to <a href="mailto:${feEsc(STORE_HELP_EMAIL)}">${feEsc(STORE_HELP_EMAIL)}</a>.`
    ),
  ].join("");
}

/** Subtotal / delivery (when it applies) / coupon / total rows. */
function orderTotals(
  order: Pick<StoreOrder, "subtotal_cents" | "delivery_cents" | "discount_cents" | "total_cents" | "fulfilment_method">
): Array<{ label: string; value: string; strong?: boolean }> {
  const discount = order.discount_cents ?? 0;
  const delivery = order.fulfilment_method === "delivery" || (order.delivery_cents ?? 0) > 0;
  return [
    { label: "Subtotal", value: formatZar(order.subtotal_cents ?? 0) },
    ...(delivery ? [{ label: "Delivery", value: (order.delivery_cents ?? 0) > 0 ? formatZar(order.delivery_cents ?? 0) : "Free" }] : []),
    ...(discount > 0 ? [{ label: "Coupon discount", value: `− ${formatZar(discount)}` }] : []),
    { label: "Total", value: formatZar(order.total_cents), strong: true },
  ];
}

/** The buyer's "where it's going" notice: address, phone, and what delivery cost. */
function deliveryNotice(order: StoreOrder, printedBook = false): string {
  const lines = addressLines(order.delivery_address);
  const parts = [
    ...lines.map(feEsc),
    order.buyer_phone ? `Phone: ${feEsc(order.buyer_phone)}` : "",
  ].filter(Boolean);
  // The printed Year-End Review: nothing ships before its date, so say so first.
  const opens = printedBook ? `${feEsc(PRINTED_OPENS_LINE)}<br>` : "";
  return feNotice("Delivery", `${opens}We'll email you when it's on its way. We're sending it to:<br>${parts.join("<br>")}`);
}

/**
 * True when the order holds something to read or download (My Library).
 * Physical-only orders (caps, hoodies) get no library or PDF instructions.
 * Gift and code-pack lines are digital too, but the buyer doesn't read
 * those, so only the buyer's own digital lines count.
 */
function hasOwnDigital(links: { pdfs?: EmailPdfLink[]; reads?: EmailReadLink[] }): boolean {
  return Boolean(links.pdfs?.length || links.reads?.length);
}

/**
 * `signInUrl` is a one-time My Library sign-in link for the buyer (see
 * confirmationSignInLink). It is used only when the order has something of the
 * buyer's own to read or download; physical-only and gift-only orders ignore
 * it. Without it (or when it couldn't be made) the plain links are used, so the
 * confirmation always sends. Every button here is full width, stacked in one
 * column.
 */
export function orderConfirmationEmail(
  order: StoreOrder,
  items: StoreOrderItem[],
  links: { library: string; orders: string; pdfs?: EmailPdfLink[]; reads?: EmailReadLink[]; signInUrl?: string | null },
  /** `printedBook`: the order includes the printed Year-End Review (see printed-order.ts). Adds one line about when shipping and collection open. */
  opts: { printedBook?: boolean } = {}
) {
  const packs = items.some((i) => i.purpose === "code_pack");
  const hasPdf = Boolean(links.pdfs?.length);
  const hasRead = Boolean(links.reads?.length);
  const digital = hasOwnDigital(links);
  const signInUrl = digital && links.signInUrl ? links.signInUrl : null;
  const reads = signInUrl ? links.reads?.map((r) => ({ ...r, url: signInUrl })) : links.reads;
  const body = [
    feEyebrow(`Order ${order.reference}`),
    feHeading(digital ? "Thank you. It's yours." : "Thank you for your order."),
    feParagraph(
      order.payment_method === "free"
        ? "Your code covered the whole order, so there was nothing to pay."
        : (order.discount_cents ?? 0) > 0
          ? `We've received ${formatZar(order.total_cents)} for your order, with ${formatZar(order.discount_cents)} off from your code.`
          : `We've received ${formatZar(order.total_cents)} for your order.`
    ),
    readyParagraph(items, hasPdf, hasRead),
    readButtons(reads, Boolean(signInUrl)),
    pdfButtons(links.pdfs),
    feEyebrow("Your order"),
    orderLinesTable(items),
    totalsTable(orderTotals(order)),
    packs ? feParagraph(`Your pack codes are on <a href="${feEsc(links.orders)}" style="color:${FE.YELLOW};">your orders page</a>. Hand one to each reader.`) : "",
    order.fulfilment_method === "collect"
      ? opts.printedBook
        ? feNotice("Collect", `${feEsc(PRINTED_OPENS_LINE)}<br>We'll email you when your order is ready to collect from ${feEsc(PRINTED_COLLECT_PLACE)}.`)
        : feNotice("Collect at base", "We'll email you when your order is ready to collect. Collect it from reception at the base in Potchefstroom.")
      : "",
    order.fulfilment_method === "delivery" ? deliveryNotice(order, opts.printedBook) : "",
    digital ? accessLaterSection({ library: links.library, includesPdf: hasPdf ? true : hasRead ? false : undefined, signInUrl }) : helpLine(),
  ].join("");
  return mail(`Your Fire & Fragrance order ${order.reference}`, doc("Your order is confirmed", body));
}

/** "Questions? Reply to this email…" for emails without the library block (which has its own). */
function helpLine(): string {
  return feParagraph(
    `Questions about your order? Reply to this email or write to <a href="mailto:${feEsc(STORE_HELP_EMAIL)}" style="color:${FE.YELLOW};">${feEsc(STORE_HELP_EMAIL)}</a>.`
  );
}

/**
 * Bank details stacked one per row, label over value, so nothing runs off a
 * phone screen and each value can be long-pressed and copied whole. The
 * reference is first and highlighted: it's the one people get wrong.
 */
function bankDetailsPanel(rows: Array<{ label: string; value: string; highlight?: boolean }>): string {
  const body = rows
    .map((r, i) => {
      const top = i === 0 ? "" : `border-top:1px solid ${FE.LINE};`;
      const color = r.highlight ? FE.YELLOW : FE.WHITE;
      return `<tr><td style="padding:12px 16px;${top}">
<p style="margin:0 0 4px;font-family:'Space Mono','Courier New',Courier,monospace;font-size:10px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:${FE.DIM};">${feEsc(r.label)}</p>
<p style="margin:0;font-family:'Courier New',Courier,monospace;font-size:${r.highlight ? "20px" : "17px"};font-weight:700;line-height:1.35;color:${color};word-break:break-all;-webkit-user-select:all;user-select:all;">${feEsc(r.value)}</p>
</td></tr>`;
    })
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${FE.SURFACE}" style="width:100%;margin:4px 0 18px;border:1px solid ${FE.LINE};border-left:3px solid ${FE.YELLOW};border-radius:10px;background:${FE.SURFACE};">${body}</table>`;
}

export type EftEmailItem = Pick<StoreOrderItem, "title" | "variant_label" | "quantity" | "unit_price_cents" | "purpose" | "gift_recipient_email">;

export function eftInstructionsEmail(order: StoreOrder, bank: EftDetails, thanksUrl: string, more: { items?: EftEmailItem[]; invoiceToFollow?: boolean } = {}) {
  const body = [
    feEyebrow(`Order ${order.reference}`),
    feHeading("Pay by EFT"),
    feParagraph(
      `Your order is held. Pay <strong style="color:${FE.WHITE};">${feEsc(formatZar(order.total_cents))}</strong> into the account below and use <strong style="color:${FE.WHITE};">${feEsc(order.reference)}</strong> as the payment reference, exactly as shown. We'll confirm your order once the payment reflects.`
    ),
    bankDetailsPanel([
      { label: "Payment reference", value: order.reference, highlight: true },
      { label: "Amount", value: formatZar(order.total_cents) },
      ...(order.fulfilment_method === "delivery" ? [{ label: "Includes delivery", value: formatZar(order.delivery_cents ?? 0) }] : []),
      { label: "Bank", value: bank.bank },
      { label: "Account name", value: bank.accountName },
      { label: "Account number", value: bank.accountNumber },
      { label: "Branch code", value: bank.branchCode },
    ]),
    more.invoiceToFollow ? feParagraph("We're also emailing you an invoice for this order, with the PDF attached, in a separate email.") : "",
    ...(more.items?.length ? [feEyebrow("Your order"), orderLinesTable(more.items), totalsTable(orderTotals(order))] : []),
    feButton(thanksUrl, "See your order"),
    helpLine(),
  ].join("");
  return mail(`Pay for order ${order.reference} by EFT`, doc(`EFT details for order ${order.reference}: ${formatZar(order.total_cents)}`, body));
}

/**
 * The Store invoice, sent by the Hub with the Xero PDF attached (Jack,
 * 10 Dec 2026). Card orders get it once paid (a receipt: the invoice shows
 * as paid); EFT orders get the unpaid invoice at checkout, alongside the
 * bank-details email.
 */
export function storeInvoiceEmail(
  order: StoreOrder,
  items: EftEmailItem[],
  invoice: { number: string; paid: boolean; pdfAttached: boolean },
  links: { orderUrl: string }
) {
  const body = [
    feEyebrow(`Order ${order.reference}`),
    feHeading(invoice.paid ? "Your receipt" : "Your invoice"),
    feParagraph(
      invoice.paid
        ? `Here's invoice ${feEsc(invoice.number)} for your order. It's paid: we received ${feEsc(formatZar(order.total_cents))}.`
        : `Here's invoice ${feEsc(invoice.number)} for your order. Pay it by EFT using <strong style="color:${FE.WHITE};">${feEsc(order.reference)}</strong> as the reference; the bank details are in the email we sent you with the subject "Pay for order ${feEsc(order.reference)} by EFT".`
    ),
    invoice.pdfAttached ? feNotice("Attached", `Invoice ${feEsc(invoice.number)} (PDF)`) : "",
    feEyebrow("Your order"),
    orderLinesTable(items),
    totalsTable(orderTotals(order)),
    feButton(links.orderUrl, "See your order"),
    helpLine(),
  ].join("");
  return mail(
    invoice.paid ? `Receipt for order ${order.reference} (invoice ${invoice.number})` : `Invoice ${invoice.number} for order ${order.reference}`,
    doc(invoice.paid ? `Invoice ${invoice.number}, paid` : `Invoice ${invoice.number}: ${formatZar(order.total_cents)} to pay`, body)
  );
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

export function fulfilmentEmail(
  order: Pick<StoreOrder, "reference">,
  status: FulfilmentStatus,
  tracking: string | null,
  ordersUrl: string,
  /** `printedBook`: the order includes the printed Year-End Review. Adds the opening date to the preorder email and names our offices for collection. */
  opts: { printedBook?: boolean } = {}
) {
  const lines: Record<FulfilmentStatus, string> = {
    preorder: opts.printedBook ? `Your preorder is in. ${PRINTED_OPENS_LINE} We'll email you when it's ready.` : "Your preorder is in. We'll email you when it's ready.",
    to_pack: "We're packing your order now.",
    ready_to_collect: opts.printedBook
      ? `Your order is ready to collect. Pick it up from ${PRINTED_COLLECT_PLACE}.`
      : "Your order is ready to collect. Pick it up from reception at the base in Potchefstroom.",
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
    helpLine(),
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

/**
 * Order lines, laid out to fit a phone: the item with "qty × unit price"
 * under it on the left, the line total on the right. All text escaped.
 */
function orderLinesTable(items: EftEmailItem[]): string {
  const rows = items
    .map((i) => {
      const unit = i.unit_price_cents ?? 0;
      // Qty is shown under the title, so self lines drop itemLine's "× n".
      const label = i.purpose === "self" ? `${i.title}${i.variant_label ? ` (${i.variant_label})` : ""}` : itemLine(i);
      const qty = `${i.quantity} × ${formatZar(unit)}`;
      return `<tr>${cell(`${feEsc(label)}<br><span style="font-size:12px;color:${FE.DIM};">${feEsc(qty)}</span>`)}${cell(feEsc(formatZar(unit * i.quantity)), "right", `color:${FE.WHITE};white-space:nowrap;`)}</tr>`;
    })
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${FE.SURFACE}" style="width:100%;margin:4px 0 14px;border:1px solid ${FE.LINE};background:${FE.SURFACE};">${rows}</table>`;
}

/** Subtotal / delivery / discount / total, right-aligned like a receipt. */
function totalsTable(rows: Array<{ label: string; value: string; strong?: boolean }>): string {
  const body = rows
    .map((r) => {
      const strong = r.strong ? `color:${FE.WHITE};font-weight:700;` : "";
      return `<tr>${cell(feEsc(r.label), "left", strong)}${cell(feEsc(r.value), "right", `${strong}white-space:nowrap;`)}</tr>`;
    })
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 18px;">${body}</table>`;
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
    hasPdf || reads?.length ? accessLaterSection({ includesPdf: hasPdf ? true : reads?.length ? false : undefined }) : helpLine(),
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

// ── EFT paid on proof (519) ─────────────────────────────────
/** Who hears about each EFT order settled on the buyer's proof (Jack, 14 Dec 2026). */
export const EFT_VERIFY_NOTIFY_TO = "media@ffsouthafrica.com";
/** Sent as Fire & Fragrance SA <noreply@ffsahub.com>, whatever RESEND_FROM_EMAIL says. */
export const EFT_VERIFY_FROM = { name: "Fire & Fragrance SA", email: "noreply@ffsahub.com" } as const;

/**
 * Media's notice that an EFT order was settled on the buyer's proof of
 * payment, before anyone checked the bank. Reference, buyer, amount, a link
 * to the proof (the staff-only proof route, which opens a 60-second signed
 * URL, so the email itself never carries a storage link) and the queue.
 * Subject: "Store: ST-XXXXXX paid on proof · check the bank · <Buyer>".
 */
export function eftAutoSettledEmail(
  order: Pick<StoreOrder, "reference" | "buyer_name" | "buyer_email" | "total_cents" | "paid_at">,
  items: EftEmailItem[],
  links: { proofUrl: string; queueUrl: string; orderUrl: string }
) {
  const name = subjectText(order.buyer_name);
  const who = name || subjectText(order.buyer_email);
  const body = [
    feEyebrow(`Store · EFT to verify · ${order.reference}`),
    feHeading(`${order.reference} was paid on proof. Check the bank.`),
    feParagraph(
      `The buyer uploaded proof of an EFT, so the Hub gave them their purchase straight away. Look for ${feEsc(formatZar(order.total_cents))} with reference ${feEsc(order.reference)} in the bank, then press <strong>Confirm received</strong> in the EFT to verify queue. If the money never arrives, press <strong>Revoke</strong> there to take the access back.`
    ),
    feCoords([
      { label: "Reference", value: order.reference },
      { label: "Amount", value: formatZar(order.total_cents) },
      { label: "Buyer", value: name || "No name given" },
      { label: "Paid on proof", value: sastDateTime(order.paid_at) || "Just now" },
    ]),
    order.buyer_email ? feParagraph(`<a href="mailto:${feEsc(order.buyer_email)}" style="color:${FE.YELLOW};">${feEsc(order.buyer_email)}</a>`) : "",
    items.length ? orderLinesTable(items) : "",
    feButton(links.proofUrl, "Open the proof of payment"),
    feButton(links.queueUrl, "EFT to verify queue", "outline"),
    feButton(links.orderUrl, "Open the order", "link"),
    feParagraph("The proof link needs a Hub sign-in with Store access."),
  ].join("");
  return mail(
    who ? `Store: ${order.reference} paid on proof · check the bank · ${who}` : `Store: ${order.reference} paid on proof · check the bank`,
    doc(`${order.reference} · ${formatZar(order.total_cents)}${name ? ` · ${name}` : ""} · check the bank`, body)
  );
}
