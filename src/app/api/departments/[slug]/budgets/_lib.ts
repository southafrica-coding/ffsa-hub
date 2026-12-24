import { NextResponse } from "next/server";
import { serverError } from "@/lib/departments/http";
import {
  BUDGET_PERIOD_TYPES,
  BUDGET_STATUSES,
  isMissingSchemaError,
  isUuid,
  NOT_SET_UP,
  optionalText,
  optionalUuid,
  pick,
  type Db,
} from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";

export const BUDGET_COLUMNS = "id, department_id, name, fiscal_year, period_type, status, total_planned_cents, created_by, created_at, updated_at";
export const LINE_COLUMNS =
  "id, budget_id, department_id, name, category, planned_cents, xero_account_code, xero_tracking_option, sort_order, is_active, created_at, updated_at";

export interface BudgetRow {
  id: string; department_id: string; name: string; fiscal_year: number; period_type: string; status: string;
  total_planned_cents: number; created_by: string | null; created_at: string | null; updated_at: string | null;
}
export interface LineRow {
  id: string; budget_id: string; department_id: string; name: string; category: string | null; planned_cents: number;
  xero_account_code: string | null; xero_tracking_option: string | null; sort_order: number; is_active: boolean;
  created_at: string | null; updated_at: string | null;
}
export interface LineActualRow {
  budget_line_id: string; planned_cents: number; approved_cents: number; pending_cents: number; remaining_cents: number;
  remaining_after_pending_cents: number; receipt_count: number;
}

export function budgetDbError(error: unknown) {
  if (isMissingSchemaError(error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
  const code = (error as { code?: string } | null)?.code;
  if (code === "23514") return NextResponse.json({ error: "The budget values are not valid" }, { status: 400 });
  if (code === "23503") return NextResponse.json({ error: "A referenced record does not exist" }, { status: 400 });
  return serverError(error);
}

/** 545 lets finance staff write budgets as well as the department leader (canEditBudget). */
export async function canWriteBudgets(canEditBudget: boolean): Promise<boolean> {
  if (canEditBudget) return true;
  const fin = await openFinance("staff");
  return isFinanceOpen(fin) && fin.isFinanceStaff;
}

export function budgetToDto(b: BudgetRow) {
  return {
    id: b.id,
    departmentId: b.department_id,
    name: b.name,
    fiscalYear: b.fiscal_year,
    periodType: b.period_type,
    status: b.status,
    totalPlannedCents: Number(b.total_planned_cents),
    createdBy: b.created_by ?? null,
    createdAt: b.created_at ?? null,
    updatedAt: b.updated_at ?? null,
  };
}

export function lineToDto(l: LineRow, a?: LineActualRow) {
  const planned = Number(a?.planned_cents ?? l.planned_cents);
  const approved = Number(a?.approved_cents ?? 0);
  const pending = Number(a?.pending_cents ?? 0);
  return {
    id: l.id,
    budgetId: l.budget_id,
    departmentId: l.department_id,
    name: l.name,
    category: l.category ?? null,
    plannedCents: Number(l.planned_cents),
    xeroAccountCode: l.xero_account_code ?? null,
    xeroTrackingOption: l.xero_tracking_option ?? null,
    sortOrder: l.sort_order ?? 0,
    isActive: l.is_active ?? true,
    approvedCents: approved,
    pendingCents: pending,
    remainingCents: a ? Number(a.remaining_cents) : planned - approved,
    remainingAfterPendingCents: a ? Number(a.remaining_after_pending_cents) : planned - approved - pending,
    receiptCount: Number(a?.receipt_count ?? 0),
    createdAt: l.created_at ?? null,
    updatedAt: l.updated_at ?? null,
  };
}

type Parsed<T> = { ok: true; data: T } | { ok: false; error: string };

function cents(v: unknown, field: string): Parsed<number> {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000_000_00) return { ok: false, error: `${field} must be a whole number of cents, 0 or more` };
  return { ok: true, data: n };
}

export function parseBudgetBody(raw: unknown, partial: boolean): Parsed<Record<string, unknown>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Invalid JSON body" };
  const b = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (!partial || b.name !== undefined) {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (!name || name.length > 200) return { ok: false, error: "name is required and must be 200 characters or fewer" };
    out.name = name;
  }
  const fy = pick(b, "fiscalYear", "fiscal_year");
  if (!partial || fy !== undefined) {
    const n = Number(fy);
    if (!Number.isInteger(n) || n < 2020 || n > 2100) return { ok: false, error: "fiscalYear must be a whole year between 2020 and 2100" };
    out.fiscal_year = n;
  }
  const pt = pick(b, "periodType", "period_type");
  if (!partial || pt !== undefined) {
    if (typeof pt !== "string" || !(BUDGET_PERIOD_TYPES as readonly string[]).includes(pt)) return { ok: false, error: "periodType must be annual, quarterly, monthly, or event" };
    out.period_type = pt;
  }
  if (b.status !== undefined) {
    if (typeof b.status !== "string" || !(BUDGET_STATUSES as readonly string[]).includes(b.status)) return { ok: false, error: "status must be draft, active, or closed" };
    out.status = b.status;
  }
  const tp = pick(b, "totalPlannedCents", "total_planned_cents");
  if (tp !== undefined) {
    const c = cents(tp, "totalPlannedCents");
    if (!c.ok) return c;
    out.total_planned_cents = c.data;
  }
  if (partial && Object.keys(out).length === 0) return { ok: false, error: "Nothing to update" };
  return { ok: true, data: out };
}

export function parseLineBody(raw: unknown, partial: boolean): Parsed<Record<string, unknown>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Invalid JSON body" };
  const b = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (!partial || b.name !== undefined) {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (!name || name.length > 200) return { ok: false, error: "name is required and must be 200 characters or fewer" };
    out.name = name;
  }
  if (b.category !== undefined) {
    const c = optionalText(b.category, 64);
    if (!c.ok) return { ok: false, error: "category must be 64 characters or fewer" };
    out.category = c.value;
  }
  const pc = pick(b, "plannedCents", "planned_cents");
  if (pc !== undefined) {
    const c = cents(pc, "plannedCents");
    if (!c.ok) return c;
    out.planned_cents = c.data;
  } else if (!partial) {
    out.planned_cents = 0;
  }
  const code = pick(b, "xeroAccountCode", "xero_account_code");
  if (code !== undefined) {
    const c = optionalText(code, 50);
    if (!c.ok) return { ok: false, error: "xeroAccountCode must be 50 characters or fewer" };
    out.xero_account_code = c.value;
  }
  const tr = pick(b, "xeroTrackingOption", "xero_tracking_option");
  if (tr !== undefined) {
    const c = optionalText(tr, 200);
    if (!c.ok) return { ok: false, error: "xeroTrackingOption must be 200 characters or fewer" };
    out.xero_tracking_option = c.value;
  }
  const so = pick(b, "sortOrder", "sort_order");
  if (so !== undefined) {
    const n = Number(so);
    if (!Number.isInteger(n)) return { ok: false, error: "sortOrder must be a whole number" };
    out.sort_order = n;
  }
  const ia = pick(b, "isActive", "is_active");
  if (ia !== undefined) {
    if (typeof ia !== "boolean") return { ok: false, error: "isActive must be true or false" };
    out.is_active = ia;
  }
  if (partial && Object.keys(out).length === 0) return { ok: false, error: "Nothing to update" };
  return { ok: true, data: out };
}

export async function loadBudget(admin: Db, departmentId: string, budgetId: string): Promise<{ budget: BudgetRow | null; error: unknown }> {
  if (!isUuid(budgetId)) return { budget: null, error: null };
  const { data, error } = await admin.from("department_budgets").select(BUDGET_COLUMNS).eq("id", budgetId).eq("department_id", departmentId).maybeSingle();
  return { budget: (data as BudgetRow | null) ?? null, error };
}

/**
 * Lines + live actuals for a department. Actuals come from the service role so
 * regular members see full department totals (the views are security_invoker).
 */
export async function loadBudgetDetails(admin: Db, departmentId: string, budgetIds: readonly string[]) {
  const [lines, actuals, unbudgeted] = await Promise.all([
    budgetIds.length
      ? admin.from("department_budget_lines").select(LINE_COLUMNS).in("budget_id", budgetIds as string[]).order("sort_order", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    budgetIds.length
      ? admin.from("v_department_budget_line_actuals")
          .select("budget_line_id, planned_cents, approved_cents, pending_cents, remaining_cents, remaining_after_pending_cents, receipt_count")
          .in("budget_id", budgetIds as string[])
      : Promise.resolve({ data: [], error: null }),
    admin.from("v_department_unbudgeted_receipt_actuals").select("department_id, approved_cents, pending_cents, total_active_cents, receipt_count").eq("department_id", departmentId).maybeSingle(),
  ]);
  const error = lines.error ?? actuals.error ?? unbudgeted.error ?? null;
  const actualByLine = new Map<string, LineActualRow>(((actuals.data ?? []) as LineActualRow[]).map((a) => [a.budget_line_id, a]));
  const linesByBudget = new Map<string, ReturnType<typeof lineToDto>[]>();
  for (const l of (lines.data ?? []) as LineRow[]) {
    const list = linesByBudget.get(l.budget_id) ?? [];
    list.push(lineToDto(l, actualByLine.get(l.id)));
    linesByBudget.set(l.budget_id, list);
  }
  const u = unbudgeted.data as { approved_cents: number; pending_cents: number; total_active_cents: number; receipt_count: number } | null;
  return {
    error,
    linesByBudget,
    unbudgeted: {
      unbudgetedTotalCents: Number(u?.total_active_cents ?? 0),
      unbudgetedApprovedCents: Number(u?.approved_cents ?? 0),
      unbudgetedPendingCents: Number(u?.pending_cents ?? 0),
      unbudgetedReceiptCount: Number(u?.receipt_count ?? 0),
    },
  };
}

export function budgetTotals(lines: ReturnType<typeof lineToDto>[]) {
  const t = { plannedCents: 0, approvedCents: 0, pendingCents: 0, remainingCents: 0, linesPlannedCents: 0 };
  for (const l of lines) {
    t.plannedCents += l.plannedCents;
    t.approvedCents += l.approvedCents;
    t.pendingCents += l.pendingCents;
  }
  t.linesPlannedCents = t.plannedCents;
  t.remainingCents = t.plannedCents - t.approvedCents;
  return t;
}

export { optionalUuid };
