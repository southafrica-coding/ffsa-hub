import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import { isUuid } from "@/lib/departments/receipts-545";
import {
  BUDGET_COLUMNS,
  budgetDbError,
  budgetToDto,
  budgetTotals,
  canWriteBudgets,
  loadBudget,
  loadBudgetDetails,
  parseBudgetBody,
  type BudgetRow,
} from "./_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string }> };

/** GET /api/departments/[slug]/budgets?fiscalYear=&status= — budgets with lines and live actuals. */
export async function GET(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;
  const url = new URL(request.url);
  let q = opened.admin.from("department_budgets").select(BUDGET_COLUMNS).eq("department_id", opened.department.id)
    .order("fiscal_year", { ascending: false }).order("created_at", { ascending: false });
  const fy = url.searchParams.get("fiscalYear");
  if (fy) {
    const n = Number(fy);
    if (!Number.isInteger(n)) return badRequest("fiscalYear must be a year");
    q = q.eq("fiscal_year", n);
  }
  const status = url.searchParams.get("status");
  if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) return budgetDbError(error);
  const budgets = (data ?? []) as BudgetRow[];
  const details = await loadBudgetDetails(opened.admin, opened.department.id, budgets.map((b) => b.id));
  if (details.error) return budgetDbError(details.error);
  return NextResponse.json({
    department: { id: opened.department.id, slug: opened.department.slug, name: opened.department.name },
    canEditBudgets: await canWriteBudgets(opened.access.canEditBudget),
    budgets: budgets.map((b) => {
      const lines = details.linesByBudget.get(b.id) ?? [];
      return { ...budgetToDto(b), lines, totals: budgetTotals(lines) };
    }),
    unbudgeted: details.unbudgeted,
  });
}

/** POST { name, fiscalYear, periodType, status?, totalPlannedCents? } */
export async function POST(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseBudgetBody(body.value, false);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await opened.admin
    .from("department_budgets")
    .insert({ ...parsed.data, department_id: opened.department.id, created_by: opened.userId })
    .select(BUDGET_COLUMNS)
    .single();
  if (error || !data) return budgetDbError(error);
  return NextResponse.json({ budget: { ...budgetToDto(data as BudgetRow), lines: [], totals: budgetTotals([]) } }, { status: 201 });
}

async function budgetIdFrom(request: Request, body?: Record<string, unknown>): Promise<string | null> {
  const url = new URL(request.url);
  const id = (body?.budgetId ?? body?.id ?? url.searchParams.get("budgetId")) as unknown;
  return isUuid(id) ? id : null;
}

/** PATCH ?budgetId= or { budgetId, ...fields } — collection-level update by id. */
export async function PATCH(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const body = await readJson(request);
  if (!body.ok || !body.value || typeof body.value !== "object") return badRequest("Invalid JSON body");
  const id = await budgetIdFrom(request, body.value as Record<string, unknown>);
  if (!id) return badRequest("budgetId is required");
  const parsed = parseBudgetBody(body.value, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await opened.admin.from("department_budgets").update(parsed.data).eq("id", id).eq("department_id", opened.department.id).select(BUDGET_COLUMNS);
  if (error) return budgetDbError(error);
  const row = ((data ?? []) as BudgetRow[])[0];
  if (!row) return notFound("Budget not found");
  return NextResponse.json({ budget: budgetToDto(row) });
}

/** DELETE ?budgetId= — deletes the budget and its lines (cascade). */
export async function DELETE(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const id = await budgetIdFrom(request);
  if (!id) return badRequest("budgetId is required");
  const found = await loadBudget(opened.admin, opened.department.id, id);
  if (found.error) return budgetDbError(found.error);
  if (!found.budget) return notFound("Budget not found");
  const { error } = await opened.admin.from("department_budgets").delete().eq("id", id).eq("department_id", opened.department.id);
  if (error) return budgetDbError(error);
  return NextResponse.json({ success: true, deletedId: id });
}
