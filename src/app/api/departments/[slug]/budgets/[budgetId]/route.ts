import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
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
} from "../_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string; budgetId: string }> };

export async function GET(request: Request, { params }: Ctx) {
  void request;
  const { slug, budgetId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  const found = await loadBudget(opened.admin, opened.department.id, budgetId);
  if (found.error) return budgetDbError(found.error);
  if (!found.budget) return notFound("Budget not found");
  const details = await loadBudgetDetails(opened.admin, opened.department.id, [found.budget.id]);
  if (details.error) return budgetDbError(details.error);
  const lines = details.linesByBudget.get(found.budget.id) ?? [];
  return NextResponse.json({
    budget: { ...budgetToDto(found.budget), lines, totals: budgetTotals(lines) },
    unbudgeted: details.unbudgeted,
    canEditBudgets: await canWriteBudgets(opened.access.canEditBudget),
  });
}

export async function PATCH(request: Request, { params }: Ctx) {
  const { slug, budgetId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseBudgetBody(body.value, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const found = await loadBudget(opened.admin, opened.department.id, budgetId);
  if (found.error) return budgetDbError(found.error);
  if (!found.budget) return notFound("Budget not found");
  const { data, error } = await opened.admin.from("department_budgets").update(parsed.data).eq("id", budgetId).eq("department_id", opened.department.id).select(BUDGET_COLUMNS);
  if (error) return budgetDbError(error);
  const row = ((data ?? []) as BudgetRow[])[0];
  if (!row) return notFound("Budget not found");
  return NextResponse.json({ budget: budgetToDto(row) });
}

export async function DELETE(request: Request, { params }: Ctx) {
  void request;
  const { slug, budgetId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const found = await loadBudget(opened.admin, opened.department.id, budgetId);
  if (found.error) return budgetDbError(found.error);
  if (!found.budget) return notFound("Budget not found");
  const { error } = await opened.admin.from("department_budgets").delete().eq("id", budgetId).eq("department_id", opened.department.id);
  if (error) return budgetDbError(error);
  return NextResponse.json({ success: true, deletedId: budgetId });
}
