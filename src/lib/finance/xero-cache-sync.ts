import { fetchXeroMirrorSource } from "@/services/xero";
import type { Db } from "@/lib/departments/receipts-545";

export interface AccountCacheRow {
  code: string;
  account_id: string | null;
  name: string;
  type: string | null;
  status: string | null;
  tax_type: string | null;
  description: string | null;
  synced_at: string;
}

export interface TrackingCacheRow {
  tracking_category_id: string;
  category_name: string;
  option_id: string;
  option_name: string;
  synced_at: string;
}

const statusOf = (s: unknown) => (typeof s === "string" ? s.toLowerCase() : null);

/** SA chart of accounts -> xero_account_cache rows (code is the PK; skip accounts without a code). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function accountCacheRows(accounts: any[], syncedAt: string): AccountCacheRow[] {
  const byCode = new Map<string, AccountCacheRow>();
  for (const a of accounts ?? []) {
    const code = typeof a?.Code === "string" ? a.Code.trim() : "";
    if (!code) continue;
    byCode.set(code, {
      code,
      account_id: a.AccountID ?? null,
      name: String(a.Name ?? code),
      type: a.Type ?? null,
      status: statusOf(a.Status),
      tax_type: a.TaxType ?? null,
      description: a.Description ?? null,
      synced_at: syncedAt,
    });
  }
  return [...byCode.values()];
}

/** Tracking categories + options -> xero_tracking_cache rows. Never includes department_id. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function trackingCacheRows(categories: any[], syncedAt: string): TrackingCacheRow[] {
  const rows = new Map<string, TrackingCacheRow>();
  for (const c of categories ?? []) {
    const categoryId = c?.TrackingCategoryID;
    if (!categoryId) continue;
    for (const o of c.Options ?? []) {
      const optionId = o?.TrackingOptionID;
      if (!optionId) continue;
      rows.set(`${categoryId}|${optionId}`, {
        tracking_category_id: String(categoryId),
        category_name: String(c.Name ?? ""),
        option_id: String(optionId),
        option_name: String(o.Name ?? ""),
        synced_at: syncedAt,
      });
    }
  }
  return [...rows.values()];
}

export type SyncResult =
  | { ok: true; accounts: number; trackingOptions: number; syncedAt: string }
  | { ok: false; status: number; error: string; dbError?: unknown };

/**
 * Pull the live SA ("za") chart of accounts and tracking categories and cache
 * them in xero_account_cache / xero_tracking_cache.
 * Existing tracking rows are UPDATEd by (tracking_category_id, option_id)
 * without touching the Hub-owned department_id; new rows are inserted.
 */
export async function syncXeroCaches(admin: Db): Promise<SyncResult> {
  const source = await fetchXeroMirrorSource(admin, "za");
  if (!source.ok) {
    return { ok: false, status: source.reason === "xero" ? 502 : 409, error: source.message };
  }
  const syncedAt = new Date().toISOString();
  const accounts = accountCacheRows(source.accounts, syncedAt);
  if (accounts.length) {
    const { error } = await admin.from("xero_account_cache").upsert(accounts, { onConflict: "code" });
    if (error) return { ok: false, status: 500, error: "Could not save the Xero accounts cache", dbError: error };
  }

  const tracking = trackingCacheRows(source.trackingCategories, syncedAt);
  const { data: existing, error: exErr } = await admin.from("xero_tracking_cache").select("tracking_category_id, option_id");
  if (exErr) return { ok: false, status: 500, error: "Could not read the Xero tracking cache", dbError: exErr };
  const known = new Set(((existing ?? []) as Array<{ tracking_category_id: string; option_id: string }>).map((r) => `${r.tracking_category_id}|${r.option_id}`));
  const inserts = tracking.filter((t) => !known.has(`${t.tracking_category_id}|${t.option_id}`));
  for (const t of tracking) {
    if (!known.has(`${t.tracking_category_id}|${t.option_id}`)) continue;
    const { error } = await admin
      .from("xero_tracking_cache")
      .update({ category_name: t.category_name, option_name: t.option_name, synced_at: t.synced_at })
      .eq("tracking_category_id", t.tracking_category_id)
      .eq("option_id", t.option_id);
    if (error) return { ok: false, status: 500, error: "Could not update the Xero tracking cache", dbError: error };
  }
  if (inserts.length) {
    const { error } = await admin.from("xero_tracking_cache").upsert(inserts, { onConflict: "tracking_category_id,option_id", ignoreDuplicates: true });
    if (error) return { ok: false, status: 500, error: "Could not save the Xero tracking cache", dbError: error };
  }
  return { ok: true, accounts: accounts.length, trackingOptions: tracking.length, syncedAt };
}
