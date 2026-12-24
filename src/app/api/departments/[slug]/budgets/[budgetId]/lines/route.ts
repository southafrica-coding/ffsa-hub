import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import { isUuid } from "@/lib/departments/receipts-545";
import {
  LINE_COLUMNS,
  budgetDbError,
  budgetTotals,
  canWriteBudgets,
  lineToDto,
  loadBudget,
  loadBudgetDetails,
  parseLineBody,
  type LineRow,
} from "../../_lib";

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
  const details = await loadBudgetDetails(opened.admin, opened.department.id, [budgetId]);
  if (details.error) return budgetDbError(details.error);
  const lines = details.linesByBudget.get(budgetId) ?? [];
  return NextResponse.json({ budgetId, lines, totals: budgetTotals(lines), unbudgeted: details.unbudgeted, canEditBudgets: await canWriteBudgets(opened.access.canEditBudget) });
}

/** POST { name, category?, plannedCents?, xeroAccountCode?, xeroTrackingOption?, sortOrder?, isActive? } */
export async function POST(request: Request, { params }: Ctx) {
  const { slug, budgetId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const found = await loadBudget(opened.admin, opened.department.id, budgetId);
  if (found.error) return budgetDbError(found.error);
  if (!found.budget) return notFound("Budget not found");
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseLineBody(body.value, false);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await opened.admin
    .from("department_budget_lines")
    .insert({ ...parsed.data, budget_id: budgetId, department_id: opened.department.id })
    .select(LINE_COLUMNS)
    .single();
  if (error || !data) return budgetDbError(error);
  return NextResponse.json({ line: lineToDto(data as LineRow) }, { status: 201 });
}

async function lineIdFrom(request: Request, body?: Record<string, unknown>) {
  const id = (body?.lineId ?? body?.id ?? new URL(request.url).searchParams.get("lineId")) as unknown;
  return isUuid(id) ? id : null;
}

/** PATCH ?lineId= or { lineId, ...fields } */
export async function PATCH(request: Request, { params }: Ctx) {
  const { slug, budgetId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const body = await readJson(request);
  if (!body.ok || !body.value || typeof body.value !== "object") return badRequest("Invalid JSON body");
  const lineId = await lineIdFrom(request, body.value as Record<string, unknown>);
  if (!lineId) return badRequest("lineId is required");
  const parsed = parseLineBody(body.value, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const found = await loadBudget(opened.admin, opened.department.id, budgetId);
  if (found.error) return budgetDbError(found.error);
  if (!found.budget) return notFound("Budget not found");
  const { data, error } = await opened.admin.from("department_budget_lines").update(parsed.data).eq("id", lineId).eq("budget_id", budgetId).eq("department_id", opened.department.id).select(LINE_COLUMNS);
  if (error) return budgetDbError(error);
  const row = ((data ?? []) as LineRow[])[0];
  if (!row) return notFound("Budget line not found");
  return NextResponse.json({ line: lineToDto(row) });
}

/** DELETE ?lineId= */
export async function DELETE(request: Request, { params }: Ctx) {
  const { slug, budgetId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  const lineId = await lineIdFrom(request);
  if (!lineId) return badRequest("lineId is required");
  const { data, error } = await opened.admin.from("department_budget_lines").delete().eq("id", lineId).eq("budget_id", budgetId).eq("department_id", opened.department.id).select("id");
  if (error) return budgetDbError(error);
  if (!((data ?? []) as unknown[]).length) return notFound("Budget line not found");
  return NextResponse.json({ success: true, deletedId: lineId });
}
