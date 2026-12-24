import { NextResponse } from "next/server";
import { serverError } from "@/lib/departments/http";
import {
  RECEIPT_COLUMNS_545,
  SPLIT_COLUMNS,
  isMissingSchemaError,
  loadSplits,
  loadUserNames,
  receiptToDto545,
  NOT_SET_UP,
  type Db,
  type ReceiptRow545,
  type SplitRow,
} from "@/lib/departments/receipts-545";

export { RECEIPT_COLUMNS_545, SPLIT_COLUMNS };

export function financeDbError(error: unknown) {
  if (isMissingSchemaError(error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
  const code = (error as { code?: string } | null)?.code;
  if (code === "23514") return NextResponse.json({ error: "The change conflicts with a receipt rule (check splits, budget line and payment details)" }, { status: 400 });
  if (code === "23503") return NextResponse.json({ error: "A referenced record does not exist" }, { status: 400 });
  return serverError(error);
}

export interface LineActual {
  budget_line_id: string;
  planned_cents: number;
  approved_cents: number;
  pending_cents: number;
}

export async function loadLineActuals(admin: Db, lineIds: readonly (string | null)[]): Promise<{ map: Map<string, LineActual>; error: unknown }> {
  const ids = Array.from(new Set(lineIds.filter((x): x is string => !!x)));
  const map = new Map<string, LineActual>();
  if (!ids.length) return { map, error: null };
  const { data, error } = await admin
    .from("v_department_budget_line_actuals")
    .select("budget_line_id, planned_cents, approved_cents, pending_cents")
    .in("budget_line_id", ids);
  if (error) return { map, error };
  for (const a of (data ?? []) as LineActual[]) map.set(a.budget_line_id, a);
  return { map, error: null };
}

export function isFlagged(r: ReceiptRow545, actuals: Map<string, LineActual>, splits: readonly SplitRow[]): boolean {
  if (r.potential_duplicate_of_id && !r.is_duplicate_dismissed) return true;
  const lines = splits.length ? splits.map((s) => s.budget_line_id) : [r.budget_line_id];
  return lines.some((id) => {
    const a = id ? actuals.get(id) : undefined;
    return !!a && Number(a.approved_cents) + Number(a.pending_cents) > Number(a.planned_cents);
  });
}

export function budgetImpact(r: ReceiptRow545, actuals: Map<string, LineActual>) {
  if (!r.budget_line_id) return null;
  const a = actuals.get(r.budget_line_id);
  if (!a) return null;
  const planned = Number(a.planned_cents);
  const approved = Number(a.approved_cents);
  const pending = Number(a.pending_cents);
  const alreadyCounted = r.status === "submitted" || r.status === "approved" || r.status === "synced_xero";
  const projected = approved + pending + (alreadyCounted ? 0 : Number(r.amount_cents));
  return {
    budgetLineId: r.budget_line_id,
    linePlannedCents: planned,
    lineApprovedCents: approved,
    linePendingCents: pending,
    projectedCents: projected,
    wouldExceedBudget: projected > planned,
  };
}

export async function decorateReceipts(admin: Db, rows: ReceiptRow545[]) {
  const [names, splitRes] = await Promise.all([
    loadUserNames(admin, rows.flatMap((r) => [r.submitted_by, r.reimbursement_owed_to_user_id])),
    loadSplits(admin, rows.map((r) => r.id)),
  ]);
  if (splitRes.error) return { error: splitRes.error, items: [] as Array<ReturnType<typeof receiptToDto545> & { flagged: boolean; budgetImpact: ReturnType<typeof budgetImpact>; departmentSlug: string | null; departmentName: string | null; reimbursementOwedToName: string | null }>, splits: splitRes.splits, actuals: new Map<string, LineActual>() };
  const lineIds = rows.flatMap((r) => [r.budget_line_id, ...(splitRes.splits.get(r.id) ?? []).map((s) => s.budget_line_id)]);
  const actuals = await loadLineActuals(admin, lineIds);
  if (actuals.error) return { error: actuals.error, items: [], splits: splitRes.splits, actuals: actuals.map };
  const deptIds = Array.from(new Set(rows.map((r) => r.department_id)));
  const deptNames = new Map<string, { slug: string; name: string }>();
  if (deptIds.length) {
    const { data } = await admin.from("staff_ministries").select("id, slug, name").in("id", deptIds);
    for (const d of (data ?? []) as Array<{ id: string; slug: string; name: string }>) deptNames.set(d.id, { slug: d.slug, name: d.name });
  }
  const items = rows.map((r) => {
    const splits = splitRes.splits.get(r.id) ?? [];
    return {
      ...receiptToDto545(r, names, splits),
      departmentSlug: deptNames.get(r.department_id)?.slug ?? null,
      departmentName: deptNames.get(r.department_id)?.name ?? null,
      reimbursementOwedToName: r.reimbursement_owed_to_user_id ? names.get(r.reimbursement_owed_to_user_id) ?? null : null,
      flagged: isFlagged(r, actuals.map, splits),
      budgetImpact: budgetImpact(r, actuals.map),
    };
  });
  return { error: null, items, splits: splitRes.splits, actuals: actuals.map };
}

export interface FinanceFilters {
  departmentId?: string | null;
  from?: string | null;
  to?: string | null;
  paymentMethod?: string | null;
  status?: string | null;
  xeroSync?: string | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyFilters(q: any, f: FinanceFilters) {
  if (f.departmentId) q = q.eq("department_id", f.departmentId);
  if (f.from) q = q.gte("receipt_date", f.from);
  if (f.to) q = q.lte("receipt_date", f.to);
  if (f.paymentMethod) q = q.eq("payment_method", f.paymentMethod);
  if (f.status) q = q.eq("status", f.status);
  if (f.xeroSync === "synced") q = q.eq("status", "synced_xero");
  if (f.xeroSync === "not_synced") q = q.neq("status", "synced_xero");
  return q;
}
