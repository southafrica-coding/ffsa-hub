import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { serverError } from "@/lib/departments/http";
import { isMissingSchemaError, NOT_SET_UP } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";

export const dynamic = "force-dynamic";

/** GET /api/finance/xero/accounts?includeArchived=true — cached SA accounts + tracking options (active staff). */
export async function GET(request: Request) {
  const fin = await openFinance("staff");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const includeArchived = new URL(request.url).searchParams.get("includeArchived") === "true";
  const [accounts, tracking] = await Promise.all([
    admin.from("xero_account_cache").select("code, account_id, name, type, status, tax_type, description, synced_at").order("code", { ascending: true }),
    admin.from("xero_tracking_cache").select("id, tracking_category_id, category_name, option_id, option_name, department_id, synced_at").order("category_name", { ascending: true }).order("option_name", { ascending: true }),
  ]);
  const error = accounts.error ?? tracking.error;
  if (error) return isMissingSchemaError(error) ? NextResponse.json({ error: NOT_SET_UP }, { status: 503 }) : serverError(error);
  type A = { code: string; account_id: string | null; name: string; type: string | null; status: string | null; tax_type: string | null; description: string | null; synced_at: string | null };
  type T = { id: string; tracking_category_id: string; category_name: string; option_id: string; option_name: string; department_id: string | null; synced_at: string | null };
  const acc = ((accounts.data ?? []) as A[]).filter((a) => includeArchived || !a.status || a.status === "active");
  const tr = (tracking.data ?? []) as T[];
  const synced = [...acc.map((a) => a.synced_at), ...tr.map((t) => t.synced_at)].filter((x): x is string => !!x).sort().pop() ?? null;
  return NextResponse.json({
    region: "za",
    accounts: acc.map((a) => ({ code: a.code, accountId: a.account_id, name: a.name, type: a.type, status: a.status, taxType: a.tax_type, description: a.description })),
    trackingOptions: tr.map((t) => ({
      id: t.id,
      trackingCategoryId: t.tracking_category_id,
      categoryName: t.category_name,
      optionId: t.option_id,
      optionName: t.option_name,
      departmentId: t.department_id,
    })),
    lastSyncedAt: synced,
    canSync: fin.isFinanceStaff,
  });
}
