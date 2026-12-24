import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import { isUuid } from "@/lib/departments/receipts-545";
import { LINE_COLUMNS, budgetDbError, canWriteBudgets, lineToDto, loadBudget, parseLineBody, type LineRow } from "../../../_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string; budgetId: string; lineId: string }> };

export async function PATCH(request: Request, { params }: Ctx) {
  const { slug, budgetId, lineId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  if (!isUuid(lineId)) return notFound("Budget line not found");
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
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

export async function DELETE(request: Request, { params }: Ctx) {
  void request;
  const { slug, budgetId, lineId } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!(await canWriteBudgets(opened.access.canEditBudget))) return NextResponse.json({ error: "Only department leaders or finance can manage budgets" }, { status: 403 });
  if (!isUuid(lineId)) return notFound("Budget line not found");
  const { data, error } = await opened.admin.from("department_budget_lines").delete().eq("id", lineId).eq("budget_id", budgetId).eq("department_id", opened.department.id).select("id");
  if (error) return budgetDbError(error);
  if (!((data ?? []) as unknown[]).length) return notFound("Budget line not found");
  return NextResponse.json({ success: true, deletedId: lineId });
}
