import { NextResponse } from "next/server";
import { badRequest, readJson, serverError } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import {
  RECEIPT_COLUMNS,
  isDepartmentReceiptStatus,
  isMissingTableError,
  mapReceiptRowToDto,
  summarizeReceipts,
  validateCreateReceiptPayload,
  type DepartmentReceiptRow,
} from "./_lib";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadSubmitterNames(admin: any, userIds: readonly string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { data } = await admin.from("users").select("id, first_name, last_name, preferred_name").in("id", unique);
  for (const row of (data ?? []) as Array<{ id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null }>) {
    const full = `${row.preferred_name?.trim() || row.first_name?.trim() || ""} ${row.last_name?.trim() || ""}`.trim();
    if (full) map.set(row.id, full);
  }
  return map;
}

function receiptsDbError(error: unknown) {
  if (isMissingTableError(error)) return NextResponse.json({ error: "Department receipts are not set up yet" }, { status: 503 });
  return serverError(error);
}

export async function GET(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const categoryParam = url.searchParams.get("category")?.trim() || null;
  const mineOnly = url.searchParams.get("mine") === "true";
  if (statusParam && !isDepartmentReceiptStatus(statusParam)) {
    return badRequest("status must be submitted, approved, synced_xero, or rejected");
  }

  const canReviewAll = opened.access.canSeeBudget || opened.access.canEditBudget;
  let query = opened.admin
    .from("department_receipts")
    .select(RECEIPT_COLUMNS)
    .eq("department_id", opened.department.id)
    .order("receipt_date", { ascending: false })
    .order("created_at", { ascending: false });
  if (!canReviewAll || mineOnly) query = query.eq("submitted_by", opened.userId);
  if (statusParam) query = query.eq("status", statusParam);
  if (categoryParam) query = query.eq("category", categoryParam);

  const { data, error } = await query;
  if (error) return receiptsDbError(error);

  const rows = (data ?? []) as DepartmentReceiptRow[];
  const names = await loadSubmitterNames(opened.admin, rows.map((r) => r.submitted_by));
  return NextResponse.json({
    department: { id: opened.department.id, slug: opened.department.slug, name: opened.department.name },
    canReview: opened.access.canEditBudget,
    receipts: rows.map((r) => mapReceiptRowToDto(r, names)),
    summary: summarizeReceipts(rows),
  });
}

export async function POST(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!opened.access.canSeeDepartmentDetail) {
    return NextResponse.json({ error: "Only department members can submit receipts" }, { status: 403 });
  }

  const parsed = await readJson(request);
  if (!parsed.ok) return badRequest("Invalid JSON body");
  const validated = validateCreateReceiptPayload(parsed.value);
  if (!validated.ok) return badRequest(validated.error);

  const { data: inserted, error } = await opened.admin
    .from("department_receipts")
    .insert({
      department_id: opened.department.id,
      submitted_by: opened.userId,
      amount_cents: validated.data.amountCents,
      merchant: validated.data.merchant,
      receipt_date: validated.data.receiptDate,
      storage_path: validated.data.storagePath,
      category: validated.data.category,
      status: "submitted",
      xero_ref: null,
    })
    .select(RECEIPT_COLUMNS)
    .single();
  if (error || !inserted) return receiptsDbError(error);

  const names = await loadSubmitterNames(opened.admin, [opened.userId]);
  return NextResponse.json({ receipt: mapReceiptRowToDto(inserted as DepartmentReceiptRow, names) }, { status: 201 });
}
