// ============================================================
// Store — settle a paid order and tell people
// ============================================================
// Shared by the PayFast ITN and Media's "Mark EFT paid". Runs the guarded
// settle (services/store.ts), then sends: the buyer's confirmation, one
// gift email per gift code, and a notice to Media. Emails are best-effort
// and flag-guarded (STORE_EMAILS_ENABLED); a failed email never undoes a
// payment.
// ============================================================

import "server-only";
import { settleStoreOrder, listEntitlementsFor, listCodesForItems } from "@/services/store";
import { appUrl, storeEmailsEnabled } from "./flags";
import { emailPdfPath } from "./signing";
import { planSettlement } from "./settle";
import { orderHasPrintedBook } from "./printed-order";
import { EFT_VERIFY_FROM, EFT_VERIFY_NOTIFY_TO, eftAutoSettledEmail, giftEmail, mediaNoticeEmail, mediaNotifyAddresses, orderConfirmationEmail, sendStoreEmail, type EmailPdfLink, type EmailReadLink, type StoreEmailSender } from "./emails";
import { EFT_VERIFY_PATH, isMissingColumnError } from "./eft-verify-shared";
import type { StoreCode, StoreEntitlement, StoreOrderItem } from "./types";
import { invoiceStoreOrder, storeInvoiceApplies, storeXeroConfig } from "./xero-invoice";
import { afterResponse } from "./after-response";
import { confirmationSignInLink } from "./confirmation-sign-in";
import { makeBuyerSignInLink } from "./sign-in";

type Client = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * `eftAutoSettle` (519): the buyer just uploaded EFT proof. The order is
 * settled the same way, but stamped eft_auto_settled_at in the guarded
 * update (so it waits in Media's "EFT to verify" queue), and Media gets the
 * EFT-to-verify email instead of the plain paid notice. No Xero payment is
 * recorded here (EFT never records one at settle). "unavailable" means
 * migration 519 isn't applied: nothing changed, the order stays pending.
 */
export async function settleAndNotify(
  admin: Client,
  input: { orderId: string; providerPaymentId?: string | null; markedPaidBy?: string | null },
  send: StoreEmailSender = sendStoreEmail
): Promise<"settled" | "already" | "error"> {
  const outcome = await settleAndNotifyCore(admin, input, send);
  return outcome === "unavailable" ? "error" : outcome; // unreachable without eftAutoSettle
}

/** The buyer uploaded EFT proof: settle now, flagged for Media's EFT to verify queue (519). */
export async function autoSettleEftOnProof(
  admin: Client,
  orderId: string,
  send: StoreEmailSender = sendStoreEmail
): Promise<"settled" | "already" | "error" | "unavailable"> {
  return settleAndNotifyCore(admin, { orderId, eftAutoSettle: true }, send);
}

async function settleAndNotifyCore(
  admin: Client,
  input: { orderId: string; providerPaymentId?: string | null; markedPaidBy?: string | null; eftAutoSettle?: boolean },
  send: StoreEmailSender
): Promise<"settled" | "already" | "error" | "unavailable"> {
  // Current subscription ends, so renewing extends rather than overlaps.
  const { data: pre } = await admin.from("store_orders").select("buyer_email, buyer_user_id").eq("id", input.orderId).maybeSingle();
  const currentEnds = new Map<string, Date>();
  if (pre) {
    const { data: ents } = await listEntitlementsFor(admin, { userId: pre.buyer_user_id, email: pre.buyer_email });
    for (const e of (ents ?? []) as StoreEntitlement[]) {
      if (!e.expires_at || e.revoked_at) continue;
      const end = new Date(e.expires_at);
      const cur = currentEnds.get(e.product_id);
      if (!cur || end > cur) currentEnds.set(e.product_id, end);
    }
  }

  // Codes a Revoke left behind (redeemed gifts and packs). Mint only the
  // shortfall, so Mark paid does not create a second copy of a used code.
  const { data: preItemRows, error: preItemsErr } = await admin.from("store_order_items").select("id").eq("order_id", input.orderId);
  if (preItemsErr) {
    console.error("[store/settle] could not read order items", input.orderId, preItemsErr.message);
    return "error";
  }
  const preItemIds = ((preItemRows ?? []) as Array<{ id: string }>).map((i) => i.id);
  let existingCodes: Array<{ order_item_id: string }> = [];
  if (preItemIds.length) {
    const { data: codeRows, error: codesErr } = await listCodesForItems(admin, preItemIds);
    if (codesErr) {
      console.error("[store/settle] could not read existing codes", input.orderId, codesErr.message);
      return "error";
    }
    existingCodes = (codeRows ?? []) as StoreCode[];
  }

  const result = await settleStoreOrder(admin, {
    orderId: input.orderId,
    providerPaymentId: input.providerPaymentId,
    markedPaidBy: input.markedPaidBy,
    ...(input.eftAutoSettle ? { eftAutoSettle: true } : {}),
    planFor: (order, items, products) => planSettlement(order, items, products, { currentEnds, existingCodes }),
  });
  if (result.outcome !== "settled") {
    if (result.outcome === "error" && input.eftAutoSettle && isMissingColumnError(result)) {
      console.info("[store/settle] EFT auto-settle skipped (migration 519 not applied); order stays pending", input.orderId);
      return "unavailable";
    }
    if (result.outcome === "error") console.error("[store/settle]", input.orderId, result.error);
    return result.outcome;
  }

  // Mark paid after a Revoke: drop the revoke stamp in a follow-up write.
  // It is not in the pending→paid UPDATE, because those columns are missing
  // until 519 and a missing column fails the whole claim. A 42703 here is
  // ignored; the settle already happened. Revoke also refuses once
  // marked_paid_by is set, so a second press can't take the access back.
  if (!input.eftAutoSettle) {
    const cleared = await admin
      .from("store_orders")
      .update({ eft_revoked_at: null, eft_revoked_by: null })
      .eq("id", result.order.id)
      .not("eft_revoked_at", "is", null);
    if (cleared.error && !isMissingColumnError(cleared.error)) {
      console.error("[store/settle] could not clear an EFT revoke stamp", input.orderId, cleared.error.message);
    }
  }

  const { order } = result;
  const { data: itemRows } = await admin.from("store_order_items").select("*").eq("order_id", order.id);
  const items = (itemRows ?? []) as StoreOrderItem[];
  const base = appUrl();

  try {
    const { data: ents } = await listEntitlementsFor(admin, { userId: order.buyer_user_id, email: order.buyer_email });
    const entitlements = (ents ?? []) as StoreEntitlement[];
    const pdfs = pdfLinksForOrder(items, entitlements, order.buyer_email, base);
    const reads = readLinksForOrder(items, entitlements, order.buyer_email, base);
    // A one-time sign-in link for orders with something to read, so the buyer
    // doesn't need a second email. Null (no link, or it failed) keeps the plain
    // library links; the confirmation always sends. Skipped when emails are off
    // so no auth token is minted for an email that won't go out.
    const signInUrl = storeEmailsEnabled()
      ? await confirmationSignInLink({ buyerEmail: order.buyer_email, reads, pdfs }, makeBuyerSignInLink)
      : null;
    const confirmation = orderConfirmationEmail(order, items, {
      library: `${base}/store/library`,
      orders: `${base}/store/orders`,
      pdfs,
      reads,
      signInUrl,
    }, { printedBook: await orderHasPrintedBook(admin, items) });
    await send({ to: order.buyer_email, ...confirmation, category: "store_order_confirmation", sourceId: order.id });

    const giftItems = items.filter((i) => i.purpose === "gift");
    if (giftItems.length) {
      const { data: codes } = await listCodesForItems(admin, giftItems.map((i) => i.id));
      for (const code of (codes ?? []) as StoreCode[]) {
        // A code redeemed before a Revoke already reached its person. Mark paid
        // must not send that code again. A newly minted replacement still sends.
        if (code.kind !== "gift" || !code.recipient_email || code.redeemed_at) continue;
        const item = giftItems.find((i) => i.id === code.order_item_id);
        const mail = giftEmail({
          fromName: order.buyer_name,
          title: item?.title ?? "a gift",
          code: code.code,
          message: item?.gift_message ?? null,
          redeemUrl: `${base}/store/redeem?code=${encodeURIComponent(code.code)}`,
        });
        await send({ to: code.recipient_email, ...mail, category: "store_gift", sourceId: order.id });
      }
    }

    const short = result.stockShort.length ? "Some sizes ran out between checkout and payment. Check stock before packing." : undefined;
    // Auto-settled EFT: media@ gets the EFT-to-verify email below instead.
    const notify = mediaNotifyAddresses().filter((a) => !(input.eftAutoSettle && a.toLowerCase() === EFT_VERIFY_NOTIFY_TO));
    let couponCode: string | null = null;
    if (notify.length && order.coupon_id) {
      const { data: coupon } = await admin.from("store_coupons").select("code").eq("id", order.coupon_id).maybeSingle();
      couponCode = (coupon?.code as string | undefined) ?? null;
    }
    for (const to of notify) {
      const notice = mediaNoticeEmail(order, items, `${base}/store/admin/orders/${order.id}`, short, { couponCode });
      await send({ to, ...notice, category: "store_media_notice", sourceId: order.id });
    }
  } catch (e) {
    console.error("[store/settle] email step failed for", order.id, e instanceof Error ? e.message : e);
  }
  // One per settle: only the caller that won the guarded update gets here.
  // A failed notice is logged and never undoes the settle.
  if (input.eftAutoSettle) {
    try {
      const mail = eftAutoSettledEmail(order, items, {
        proofUrl: `${base}/api/store/admin/orders/${order.id}/eft-proof`,
        queueUrl: `${base}${EFT_VERIFY_PATH}`,
        orderUrl: `${base}/store/admin/orders/${order.id}`,
      });
      const sent = await send({ to: EFT_VERIFY_NOTIFY_TO, ...mail, category: "store_eft_to_verify", sourceId: order.id, fromName: EFT_VERIFY_FROM.name, fromEmail: EFT_VERIFY_FROM.email });
      if (!sent.ok) console.error("[store/settle] EFT-to-verify notice not sent for", order.id, sent.error ?? "send failed");
    } catch (e) {
      console.error("[store/settle] EFT-to-verify notice failed for", order.id, e instanceof Error ? e.message : e);
    }
  }
  // Card orders: the paid Xero invoice, emailed with its PDF as a receipt.
  // (EFT orders got their invoice at checkout; free orders get none.)
  if ((order.payment_method === "payfast" || order.payment_method === "stripe") && storeInvoiceApplies(order, storeXeroConfig())) {
    const orderId = order.id;
    await afterResponse(() => invoiceStoreOrder(admin, orderId, send));
  }
  return "settled";
}

/** Print + Digital items the buyer kept (not gifts). One link per product. */
export function pdfLinksForOrder(
  items: StoreOrderItem[],
  entitlements: StoreEntitlement[],
  email: string,
  base: string
): EmailPdfLink[] {
  const selfIds = new Set(items.filter((i) => i.purpose === "self").map((i) => i.id));
  const seen = new Set<string>();
  const links: EmailPdfLink[] = [];
  for (const item of items) {
    if (item.purpose !== "self" || seen.has(item.product_id)) continue;
    const entitled = entitlements.some(
      (e) => e.includes_pdf && !e.revoked_at && e.email === email.toLowerCase() && e.product_id === item.product_id && e.order_item_id != null && selfIds.has(e.order_item_id)
    );
    if (!entitled) continue;
    seen.add(item.product_id);
    links.push({ title: item.title, url: `${base}${emailPdfPath({ productId: item.product_id, email })}` });
  }
  return links;
}

/** Flipbook items the buyer kept (including those that also have a PDF). One My Library link per product. */
export function readLinksForOrder(
  items: StoreOrderItem[],
  entitlements: StoreEntitlement[],
  email: string,
  base: string
): EmailReadLink[] {
  const selfIds = new Set(items.filter((i) => i.purpose === "self").map((i) => i.id));
  const seen = new Set<string>();
  const links: EmailReadLink[] = [];
  const address = email.toLowerCase();
  for (const item of items) {
    if (item.purpose !== "self" || seen.has(item.product_id)) continue;
    const mine = entitlements.filter(
      (e) => !e.revoked_at && e.email === address && e.product_id === item.product_id && e.order_item_id != null && selfIds.has(e.order_item_id)
    );
    if (!mine.length) continue;
    seen.add(item.product_id);
    links.push({ title: item.title, url: `${base}/store/library/${item.product_id}` });
  }
  return links;
}
