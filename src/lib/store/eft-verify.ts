// ============================================================
// Store — EFT paid on proof (migration 519): Media's queue and actions
// ============================================================
// An EFT order is settled when the buyer uploads proof (fulfil.ts →
// settleAndNotify with eftAutoSettle). Media then checks the bank and either
//
//   Confirm received → eft_verified_at / eft_verified_by. Records the Xero
//                      payment only when Finance has opted in with
//                      STORE_XERO_EFT_ACCOUNT_CODE (see recordEftXeroPayment);
//                      otherwise, as with Mark paid today, Finance reconciles
//                      the EFT against the checkout invoice from the bank feed.
//   Revoke           → takes back the buyer's own purchase entitlements,
//                      deletes gift/pack codes nobody has redeemed yet, and
//                      removes an unpacked fulfilment. Someone who already
//                      redeemed a code keeps that access, and the code stays.
//                      The order goes back to 'pending' (unpaid), so Mark paid
//                      still works if the money turns up later. Stock is not
//                      put back; Media does that by hand, before any later
//                      Mark paid.
//
// Both are single conditional UPDATEs on the order first (the claim), so a
// double click, a retry or Confirm racing Revoke can only ever do one of
// them, once. Revoke's claim (eft_revoked_at) comes before the access is
// removed. A Revoke that failed part-way leaves the order paid, so it stays
// on the queue and the order page and is finished by pressing Revoke there.
// Mark paid after a revoke clears the stamp; Revoke then refuses, so it
// can't take a paying buyer's access. Without migration 519 every function
// here answers "unavailable".
// ============================================================

import "server-only";
import { createXeroInvoicePayment } from "@/services/xero";
import { isMissingColumnError } from "./eft-verify-shared";
import { sastYmd, storeXeroConfig } from "./xero-invoice";
import type { StoreOrder } from "./types";

type Client = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export { EFT_VERIFY_PATH, isAwaitingEftVerification, isMissingColumnError } from "./eft-verify-shared";

/** Fulfilment steps a Revoke can still undo (nothing has left the building). */
const REVOCABLE_FULFILMENT = ["preorder", "to_pack"];

/** Orders paid on proof that Media hasn't confirmed or revoked, oldest first. */
export async function listEftToVerify(supabase: Client, limit = 200) {
  const res = await supabase
    .from("store_orders")
    .select("*, store_order_items(id, title, variant_label, quantity, purpose, unit_price_cents), store_fulfilments(status, method)")
    .eq("status", "paid")
    .eq("payment_method", "eft")
    .not("eft_auto_settled_at", "is", null)
    .is("eft_verified_at", null)
    // A hand Mark paid is finished (it clears a revoke stamp and sets
    // marked_paid_by). A revoke that stopped after the claim is still paid,
    // so it stays here and can be pressed again. The partial index
    // store_orders_eft_to_verify_idx (520) uses this same predicate.
    .is("marked_paid_by", null)
    .order("eft_auto_settled_at", { ascending: true })
    .limit(limit);
  if (res.error && isMissingColumnError(res.error)) return { data: [], error: null, unavailable: true as const };
  return { data: res.data ?? [], error: res.error ?? null, unavailable: false as const };
}

export type EftXeroPaymentOutcome =
  | { outcome: "off" }
  | { outcome: "skipped"; reason: string }
  | { outcome: "recorded"; paymentId: string }
  | { outcome: "error"; error: string };

/**
 * Record the EFT's payment against the order's Xero invoice (raised unpaid
 * at checkout). Opt-in: needs STORE_XERO_INVOICES_ENABLED=1 AND
 * STORE_XERO_EFT_ACCOUNT_CODE (the bank account the EFT landed in). Without
 * the account code nothing is sent to Xero, which is what Mark paid does
 * today: Finance reconciles the EFT from the bank feed. Once only
 * (xero_payment_id), never throws, never touches the order's status.
 */
export async function recordEftXeroPayment(admin: Client, orderId: string): Promise<EftXeroPaymentOutcome> {
  const cfg = storeXeroConfig();
  if (!cfg) return { outcome: "off" };
  const accountCode = process.env.STORE_XERO_EFT_ACCOUNT_CODE?.trim();
  if (!accountCode) return { outcome: "skipped", reason: "No STORE_XERO_EFT_ACCOUNT_CODE: Finance reconciles the EFT from the bank feed" };
  try {
    const { data: o, error } = await admin
      .from("store_orders")
      .select("id, reference, total_cents, payment_method, status, xero_invoice_id, xero_payment_id")
      .eq("id", orderId)
      .maybeSingle();
    if (error || !o) return { outcome: "error", error: error?.message ?? "order not found" };
    if (o.payment_method !== "eft" || o.status !== "paid") return { outcome: "skipped", reason: `order is ${o.payment_method} / ${o.status}` };
    if (o.xero_payment_id) return { outcome: "skipped", reason: "payment already recorded" };
    if (!o.xero_invoice_id) return { outcome: "skipped", reason: "no Xero invoice on the order" };
    if (!(o.total_cents > 0)) return { outcome: "skipped", reason: "nothing to pay" };
    const paid = await createXeroInvoicePayment(admin, "za", {
      invoiceId: o.xero_invoice_id,
      accountCode,
      amount: o.total_cents / 100,
      date: sastYmd(),
      reference: `${o.reference} EFT`,
    });
    if (!paid.ok) {
      await admin.from("store_orders").update({ invoice_error: `Xero EFT payment: ${paid.error}`.slice(0, 500) }).eq("id", orderId);
      return { outcome: "error", error: paid.error };
    }
    const paymentId = paid.paymentId ?? "recorded";
    await admin.from("store_orders").update({ xero_payment_id: paymentId, invoice_error: null }).eq("id", orderId).is("xero_payment_id", null);
    return { outcome: "recorded", paymentId };
  } catch (e) {
    return { outcome: "error", error: e instanceof Error ? e.message : "Xero payment failed" };
  }
}

export type ConfirmEftOutcome =
  | { outcome: "confirmed"; xero: EftXeroPaymentOutcome }
  | { outcome: "already" }
  | { outcome: "not_found" }
  | { outcome: "not_eligible"; reason: string }
  | { outcome: "unavailable" }
  | { outcome: "error"; error: string };

/** Media saw the money: mark the auto-settled order verified (once), then record the Xero payment if opted in. */
export async function confirmEftReceived(admin: Client, orderId: string, userId: string): Promise<ConfirmEftOutcome> {
  const { data: claimed, error } = await admin
    .from("store_orders")
    .update({ eft_verified_at: new Date().toISOString(), eft_verified_by: userId })
    .eq("id", orderId)
    .eq("status", "paid")
    .eq("payment_method", "eft")
    .not("eft_auto_settled_at", "is", null)
    .is("eft_verified_at", null)
    .is("eft_revoked_at", null)
    .select("id")
    .maybeSingle();
  if (error) return isMissingColumnError(error) ? { outcome: "unavailable" } : { outcome: "error", error: error.message ?? "update failed" };
  if (!claimed) return explainNoClaim(admin, orderId, "confirm");
  const xero = await recordEftXeroPayment(admin, orderId);
  if (xero.outcome === "error") console.error("[store/eft-verify] Xero payment not recorded for", orderId, xero.error);
  return { outcome: "confirmed", xero };
}

export type RevokeEftOutcome =
  | { outcome: "revoked"; removed: { entitlements: number; codeEntitlements: number; codes: number; fulfilment: boolean } }
  | { outcome: "already" }
  | { outcome: "not_found" }
  | { outcome: "not_eligible"; reason: string }
  | { outcome: "fulfilment_moved"; status: string }
  | { outcome: "unavailable" }
  | { outcome: "error"; error: string };

/** No money arrived: take back what the auto-settled order granted and mark it unpaid. Safe to press twice. */
export async function revokeEftOrder(admin: Client, orderId: string, userId: string): Promise<RevokeEftOutcome> {
  const { data: order, error: readErr } = await admin.from("store_orders").select("*").eq("id", orderId).maybeSingle();
  if (readErr) return isMissingColumnError(readErr) ? { outcome: "unavailable" } : { outcome: "error", error: readErr.message ?? "read failed" };
  if (!order) return { outcome: "not_found" };
  // Ask for the 519 columns by name: without the migration this errors (42703) instead of reading as null.
  const { data: flags, error: colErr } = await admin.from("store_orders").select("eft_auto_settled_at, eft_verified_at, eft_revoked_at").eq("id", orderId).maybeSingle();
  if (colErr) return isMissingColumnError(colErr) ? { outcome: "unavailable" } : { outcome: "error", error: colErr.message ?? "read failed" };
  const o = { ...(order as StoreOrder), ...(flags ?? {}) } as StoreOrder;
  if (o.payment_method !== "eft" || !o.eft_auto_settled_at) return { outcome: "not_eligible", reason: "Only EFT orders paid on proof can be revoked here" };
  if (o.eft_verified_at) return { outcome: "not_eligible", reason: "The EFT was already confirmed as received" };
  // Mark paid after a revoke (or any hand settle) must not be undone here.
  // The stamp is cleared on that settle; this also covers a clear that didn't land.
  if (o.status === "paid" && o.marked_paid_by) return { outcome: "not_eligible", reason: "This order was marked paid by hand" };
  if (o.eft_revoked_at && o.status !== "paid") return { outcome: "already" };
  if (o.status !== "paid") return { outcome: "not_eligible", reason: `The order is ${o.status}` };

  // Something already shipped or collected can't be taken back by a button.
  const { data: f } = await admin.from("store_fulfilments").select("status").eq("order_id", orderId).maybeSingle();
  if (f && !REVOCABLE_FULFILMENT.includes(String(f.status))) return { outcome: "fulfilment_moved", status: String(f.status) };

  // The claim. A second press (or a Confirm) finds eft_revoked_at / eft_verified_at set and stops.
  if (!o.eft_revoked_at) {
    const { data: claimed, error } = await admin
      .from("store_orders")
      .update({ eft_revoked_at: new Date().toISOString(), eft_revoked_by: userId })
      .eq("id", orderId)
      .eq("status", "paid")
      .eq("payment_method", "eft")
      .not("eft_auto_settled_at", "is", null)
      .is("eft_verified_at", null)
      .is("eft_revoked_at", null)
      .select("id")
      .maybeSingle();
    if (error) return isMissingColumnError(error) ? { outcome: "unavailable" } : { outcome: "error", error: error.message ?? "update failed" };
    if (!claimed) return explainNoClaim(admin, orderId, "revoke");
  }
  // From here on every step is safe to repeat (a part-way Revoke resumes above).

  const { data: itemRows, error: itemsErr } = await admin.from("store_order_items").select("id").eq("order_id", orderId);
  if (itemsErr) return { outcome: "error", error: itemsErr.message ?? "items read failed" };
  const itemIds = ((itemRows ?? []) as Array<{ id: string }>).map((i) => i.id);
  let entitlements = 0;
  const codeEntitlements = 0; // redeemed code access is kept, never revoked here
  let codes = 0;
  if (itemIds.length) {
    // The buyer's own access: deleted, like undoFreeOrder, so a later Mark paid can grant it again
    // (one purchase entitlement per order item, store_entitlements_item_self_idx).
    const del = await admin.from("store_entitlements").delete().in("order_item_id", itemIds).eq("source", "purchase").select("id");
    if (del.error) return { outcome: "error", error: del.error.message ?? "entitlements not removed" };
    entitlements = (del.data ?? []).length;
    // Unredeemed gift/pack codes are deleted so they can't be used later.
    // A redeemed code, and the entitlement it already gave someone, stay.
    // The delete is itself conditional on redeemed_at still being null.
    const { data: codeRows, error: codesErr } = await admin.from("store_codes").select("id, redeemed_at").in("order_item_id", itemIds);
    if (codesErr) return { outcome: "error", error: codesErr.message ?? "codes read failed" };
    const unredeemed = ((codeRows ?? []) as Array<{ id: string; redeemed_at: string | null }>).filter((c) => !c.redeemed_at).map((c) => c.id);
    if (unredeemed.length) {
      const gone = await admin.from("store_codes").delete().in("id", unredeemed).is("redeemed_at", null).select("id");
      if (gone.error) return { outcome: "error", error: gone.error.message ?? "codes not removed" };
      codes = (gone.data ?? []).length;
    }
  }
  const fd = await admin.from("store_fulfilments").delete().eq("order_id", orderId).in("status", REVOCABLE_FULFILMENT).select("id");
  if (fd.error) return { outcome: "error", error: fd.error.message ?? "fulfilment not removed" };

  // Unpaid again. Stock taken for merch isn't put back: Media does that by hand, before any later Mark paid.
  const { error: unpaidErr } = await admin
    .from("store_orders")
    .update({ status: "pending", paid_at: null, marked_paid_by: null })
    .eq("id", orderId)
    .eq("status", "paid")
    .not("eft_revoked_at", "is", null);
  if (unpaidErr) return { outcome: "error", error: unpaidErr.message ?? "order not marked unpaid" };
  return { outcome: "revoked", removed: { entitlements, codeEntitlements, codes, fulfilment: (fd.data ?? []).length > 0 } };
}

async function explainNoClaim(admin: Client, orderId: string, want: "confirm" | "revoke"): Promise<{ outcome: "already" } | { outcome: "not_found" } | { outcome: "not_eligible"; reason: string }> {
  const { data } = await admin.from("store_orders").select("*").eq("id", orderId).maybeSingle();
  const o = data as StoreOrder | null;
  if (!o) return { outcome: "not_found" };
  if (o.payment_method !== "eft" || !o.eft_auto_settled_at) return { outcome: "not_eligible", reason: "This order wasn't paid on proof" };
  if (o.eft_verified_at) return want === "confirm" ? { outcome: "already" } : { outcome: "not_eligible", reason: "The EFT was already confirmed as received" };
  if (o.eft_revoked_at) return want === "revoke" ? { outcome: "already" } : { outcome: "not_eligible", reason: "This order was revoked" };
  return { outcome: "not_eligible", reason: `The order is ${o.status}` };
}
