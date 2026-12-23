// ============================================================
// Store — EFT paid on proof (migration 519): the shared, pure bits
// ============================================================
// Safe for client components: no server imports.
//
// Jack, 14 Dec 2026: an EFT buyer gets their purchase as soon as they
// upload proof of payment. The order is settled (status 'paid') and stamped
// eft_auto_settled_at; it then waits in Media's "EFT to verify" queue until
// Media either confirms the money arrived (eft_verified_at) or revokes the
// access (eft_revoked_at, order back to 'pending').
// ============================================================

import type { StoreOrder } from "./types";

/** Store admin queue of EFT orders paid on proof. */
export const EFT_VERIFY_PATH = "/store/admin/eft-to-verify";

/** Columns migration 519 adds to store_orders. */
export const EFT_VERIFY_COLUMNS = ["eft_auto_settled_at", "eft_verified_at", "eft_verified_by", "eft_revoked_at", "eft_revoked_by"] as const;

/**
 * Paid on proof and still Media's to finish: the bank isn't confirmed, and
 * nobody has marked it paid by hand. A revoke that stopped after the claim
 * (eft_revoked_at set, status still paid) stays true, so Revoke is still on
 * the order. A finished revoke is pending, so it drops off.
 */
export function isAwaitingEftVerification(
  o: Pick<StoreOrder, "status" | "payment_method"> &
    Partial<Pick<StoreOrder, "eft_auto_settled_at" | "eft_verified_at" | "eft_revoked_at" | "marked_paid_by">>
): boolean {
  return o.status === "paid" && o.payment_method === "eft" && !!o.eft_auto_settled_at && !o.eft_verified_at && !o.marked_paid_by;
}

/**
 * A column the query named isn't there: Postgres 42703 or PostgREST's
 * schema-cache PGRST204 ("Could not find the 'x' column"). Means migration
 * 519 isn't applied yet, so callers keep today's behaviour.
 */
export function isMissingColumnError(e: { code?: string | null; message?: string | null; error?: string | null } | null | undefined): boolean {
  if (!e) return false;
  if (e.code === "42703" || e.code === "PGRST204") return true;
  const m = String(e.message ?? e.error ?? "");
  return /column .* does not exist/i.test(m) || /could not find the '.*' column/i.test(m);
}
