// ============================================================
// Store — the Xero invoice, emailed by the Hub with its PDF
// ============================================================
// Jack, 10 Dec 2026: the Store's invoice comes from the Hub with the Xero
// PDF attached, and EFT buyers get both the unpaid invoice and the
// bank-details email.
//
//   EFT checkout  → AUTHORISED invoice (unpaid), emailed with its PDF next
//                   to the bank-details email. Finance reconciles the EFT
//                   against it in Xero from the bank feed, as for school fees.
//   Card paid     → AUTHORISED invoice + a payment into the card clearing
//   (PayFast,       account, so the PDF reads as paid; emailed as a receipt.
//    Stripe)
//   Free (coupon) → no invoice (nothing was sold for money).
//
// Off unless STORE_XERO_INVOICES_ENABLED=1 (card orders also need
// STORE_XERO_CARD_ACCOUNT_CODE). Needs migration 507 (store_orders.xero_invoice_id …):
// an order that already has an invoice is never invoiced again. Best-effort:
// a Xero or email failure is kept on the order (invoice_error) and logged,
// and never touches the payment or the other Store emails.
//
// Jack, 10 Dec 2026: every Store product has its OWN Xero item
// (store_products.xero_item_code, migration 513), not one shared STORE code.
// A product line carries its product's item code. Delivery and coupon lines
// carry no item code but post to the same sales account (default 1000 Sales &
// Merchandise Revenue, tax NONE) so the invoice total still matches the order.
// A product without an item code means no invoice is raised — invoice_error
// names it — and there is never a fallback to a shared code.
// ============================================================

import "server-only";
import { createScheduledInvoice, createXeroInvoicePayment, getXeroInvoiceForEmail, markXeroInvoiceSent, voidInvoice } from "@/services/xero";
import { appUrl } from "./flags";
import { sendStoreEmail, storeInvoiceEmail, type StoreEmailSender } from "./emails";
import type { StoreOrder, StoreOrderItem } from "./types";

type Client = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Ledger account the delivery and coupon lines post to (what the items use). */
export const STORE_DEFAULT_SALES_ACCOUNT_CODE = "1000";

export type StoreXeroConfig = { cardAccountCode: string | null; salesAccountCode: string; dueDays: number };

/** Null when Store invoicing is off or not configured. */
export function storeXeroConfig(): StoreXeroConfig | null {
  if (process.env.STORE_XERO_INVOICES_ENABLED !== "1") return null;
  const due = Number.parseInt(process.env.STORE_XERO_DUE_DAYS ?? "", 10);
  return {
    cardAccountCode: process.env.STORE_XERO_CARD_ACCOUNT_CODE?.trim() || null,
    salesAccountCode: process.env.STORE_XERO_SALES_ACCOUNT_CODE?.trim() || STORE_DEFAULT_SALES_ACCOUNT_CODE,
    dueDays: Number.isFinite(due) && due >= 0 && due <= 60 ? due : 7,
  };
}

/** Does this order get a Store invoice email? */
export function storeInvoiceApplies(order: Pick<StoreOrder, "payment_method" | "total_cents">, cfg: StoreXeroConfig | null): boolean {
  if (!cfg || order.total_cents <= 0) return false;
  if (order.payment_method === "eft") return true;
  if (order.payment_method === "payfast" || order.payment_method === "stripe") return Boolean(cfg.cardAccountCode);
  return false;
}

/** YYYY-MM-DD in SAST (UTC+2, no DST). */
export function sastYmd(at: Date = new Date()): string {
  return new Date(at.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);
}

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type Line = {
  /** The product's own Xero item; null on delivery and coupon lines. */
  itemCode: string | null;
  description: string;
  amount: number;
  /** Delivery and coupon lines only: the sales account they post to. */
  accountCode?: string;
  taxType?: "NONE";
};

/**
 * Xero lines for a Store order: one per item (unit price × qty, carrying that
 * product's own item code), then delivery and any coupon (no item code, posted
 * to the sales account with tax NONE).
 *
 * `itemCodes` maps product_id → store_products.xero_item_code. A product with
 * no code is listed in `missing` (by title) and its line gets no code — the
 * caller must not raise the invoice then; nothing falls back to a shared code.
 */
export function storeInvoiceLines(
  order: Pick<StoreOrder, "delivery_cents" | "discount_cents">,
  items: Array<Pick<StoreOrderItem, "title" | "variant_label" | "quantity" | "unit_price_cents" | "purpose"> & { product_id?: string | null }>,
  itemCodes: ReadonlyMap<string, string | null | undefined>,
  salesAccountCode: string = STORE_DEFAULT_SALES_ACCOUNT_CODE
): { lineItems: Line[]; quantities: number[]; missing: string[] } {
  const lineItems: Line[] = [];
  const quantities: number[] = [];
  const missing: string[] = [];
  for (const i of items) {
    if (i.quantity <= 0) continue;
    const what = `${i.title}${i.variant_label ? ` (${i.variant_label})` : ""}`;
    const suffix = i.purpose === "gift" ? " (gift)" : i.purpose === "code_pack" ? " (reader codes)" : "";
    const itemCode = (i.product_id ? itemCodes.get(i.product_id) : null)?.trim() || null;
    if (!itemCode && !missing.includes(i.title)) missing.push(i.title);
    lineItems.push({ itemCode, description: `${what}${suffix}`.slice(0, 4000), amount: i.unit_price_cents / 100 });
    quantities.push(i.quantity);
  }
  if ((order.delivery_cents ?? 0) > 0) {
    lineItems.push({ itemCode: null, accountCode: salesAccountCode, taxType: "NONE", description: "Delivery", amount: (order.delivery_cents ?? 0) / 100 });
    quantities.push(1);
  }
  if ((order.discount_cents ?? 0) > 0) {
    lineItems.push({ itemCode: null, accountCode: salesAccountCode, taxType: "NONE", description: "Discount (coupon)", amount: -(order.discount_cents ?? 0) / 100 });
    quantities.push(1);
  }
  return { lineItems, quantities, missing };
}

/** product_id → Xero item code, read from store_products (migration 513). */
async function loadItemCodes(
  admin: Client,
  items: Array<Pick<StoreOrderItem, "product_id" | "quantity">>
): Promise<{ ok: true; codes: Map<string, string | null> } | { ok: false; error: string }> {
  const ids = [...new Set(items.filter((i) => i.quantity > 0 && i.product_id).map((i) => i.product_id))];
  const codes = new Map<string, string | null>();
  if (!ids.length) return { ok: true, codes };
  const { data, error } = await admin.from("store_products").select("id, xero_item_code").in("id", ids);
  if (error) return { ok: false, error: error.message ?? "read failed" };
  for (const r of (data ?? []) as Array<{ id: string; xero_item_code?: string | null }>) codes.set(r.id, r.xero_item_code ?? null);
  return { ok: true, codes };
}

export type StoreInvoiceOutcome =
  | { outcome: "off" }
  | { outcome: "skipped"; reason: string }
  | { outcome: "sent"; invoiceNumber: string }
  | { outcome: "error"; error: string };

/**
 * Raise (once), pay (card) and email the Xero invoice for one Store order.
 * Never throws.
 */
export async function invoiceStoreOrder(
  admin: Client,
  orderId: string,
  send: StoreEmailSender = sendStoreEmail
): Promise<StoreInvoiceOutcome> {
  const cfg = storeXeroConfig();
  if (!cfg) return { outcome: "off" };
  const fail = async (error: string): Promise<StoreInvoiceOutcome> => {
    console.error("[store/invoice]", orderId, error);
    await admin.from("store_orders").update({ invoice_error: error.slice(0, 500) }).eq("id", orderId);
    return { outcome: "error", error };
  };
  try {
    const { data: order, error: readErr } = await admin.from("store_orders").select("*").eq("id", orderId).maybeSingle();
    if (readErr || !order) return { outcome: "error", error: readErr?.message ?? "order not found" };
    // Migration 507 not applied: there's nowhere to remember the invoice, so
    // raising one could make a second on a retry. Don't.
    const { data: inv507, error: colErr } = await admin
      .from("store_orders")
      .select("xero_invoice_id, xero_invoice_number, xero_payment_id, invoice_emailed_at")
      .eq("id", orderId)
      .maybeSingle();
    if (colErr) return { outcome: "skipped", reason: "migration 507 not applied" };
    const o = { ...(order as StoreOrder), ...(inv507 ?? {}) } as StoreOrder & {
      xero_invoice_id?: string | null;
      xero_invoice_number?: string | null;
      xero_payment_id?: string | null;
      invoice_emailed_at?: string | null;
    };
    if (!storeInvoiceApplies(o, cfg)) return { outcome: "skipped", reason: `not invoiced (${o.payment_method})` };
    if (o.invoice_emailed_at) return { outcome: "skipped", reason: "already emailed" };
    const paidCard = o.payment_method === "payfast" || o.payment_method === "stripe";
    if (paidCard && o.status !== "paid") return { outcome: "skipped", reason: "card order not paid yet" };
    if (o.payment_method === "eft" && o.status !== "pending" && o.status !== "paid") return { outcome: "skipped", reason: `order is ${o.status}` };

    const { data: itemRows } = await admin.from("store_order_items").select("*").eq("order_id", o.id);
    const items = (itemRows ?? []) as StoreOrderItem[];

    let invoiceId = o.xero_invoice_id ?? null;
    let invoiceNumber = o.xero_invoice_number ?? null;
    if (!invoiceId) {
      const loaded = await loadItemCodes(admin, items);
      // Column missing (migration 513 not applied) lands here too: say so.
      if (!loaded.ok) return fail(`Couldn't read the products' Xero item codes (is migration 513 applied?): ${loaded.error}`);
      const { lineItems, quantities, missing } = storeInvoiceLines(o, items, loaded.codes, cfg.salesAccountCode);
      if (!lineItems.length) return { outcome: "skipped", reason: "no lines" };
      if (missing.length) {
        return fail(`No Xero item code on ${missing.map((t) => `"${t}"`).join(", ")} (set store_products.xero_item_code); invoice not raised`);
      }
      const today = sastYmd();
      const created = await createScheduledInvoice(admin, {
        region: "za",
        studentEmail: o.buyer_email,
        studentName: o.buyer_name?.trim() || o.buyer_email,
        dueDate: paidCard ? today : addDays(today, cfg.dueDays),
        reference: o.reference,
        lineItems,
        lineQuantities: quantities,
        autoSend: true,
        approve: true,
        xeroEmail: false,
        currencyCode: "ZAR",
      });
      if (!created.success || !created.invoiceId) return fail(`Xero invoice: ${created.error ?? "not created"}`);
      if (created.status !== "AUTHORISED") {
        await voidInvoice(admin, created.invoiceId, "za").catch(() => undefined);
        return fail("Xero kept the invoice as a draft (check each product's xero_item_code exists in the SA org)");
      }
      invoiceId = created.invoiceId;
      invoiceNumber = created.invoiceNumber ?? created.invoiceId;
      const { error: saveErr } = await admin
        .from("store_orders")
        .update({ xero_invoice_id: invoiceId, xero_invoice_number: invoiceNumber, invoice_error: null })
        .eq("id", o.id)
        .is("xero_invoice_id", null);
      if (saveErr) return fail(`Saved the Xero invoice ${invoiceNumber} but not on the order: ${saveErr.message}`);
    }

    if (paidCard && !o.xero_payment_id) {
      const paid = await createXeroInvoicePayment(admin, "za", {
        invoiceId: invoiceId!,
        accountCode: cfg.cardAccountCode!,
        amount: o.total_cents / 100,
        date: sastYmd(o.paid_at ? new Date(o.paid_at) : new Date()),
        reference: `${o.reference} ${o.payment_method === "stripe" ? "Stripe" : "PayFast"}${o.provider_payment_id ? ` ${o.provider_payment_id}` : ""}`,
      });
      if (!paid.ok) return fail(`Xero payment: ${paid.error}`);
      await admin.from("store_orders").update({ xero_payment_id: paid.paymentId ?? "recorded" }).eq("id", o.id);
    }

    const inv = await getXeroInvoiceForEmail(admin, "za", invoiceId!);
    if (!inv.ok) return fail(`Xero PDF: ${inv.error}`);
    const number = inv.invoiceNumber || invoiceNumber || "";
    const mail = storeInvoiceEmail(o, items, { number, paid: paidCard, pdfAttached: true }, { orderUrl: `${appUrl()}/store/orders` });
    const sent = await send({
      to: o.buyer_email,
      ...mail,
      category: paidCard ? "store_receipt" : "store_invoice",
      sourceId: o.id,
      attachments: [{ filename: `Invoice ${number}.pdf`, content: Buffer.from(inv.pdfBase64, "base64"), contentType: "application/pdf" }],
    });
    if (!sent.ok) return fail(`Email: ${sent.error ?? "send failed"}`);
    if (sent.skipped) return { outcome: "skipped", reason: "STORE_EMAILS_ENABLED is off" };
    await admin.from("store_orders").update({ invoice_emailed_at: new Date().toISOString(), invoice_error: null }).eq("id", o.id);
    await markXeroInvoiceSent(admin, "za", invoiceId!).catch(() => undefined);
    return { outcome: "sent", invoiceNumber: number };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "invoice step failed");
  }
}
