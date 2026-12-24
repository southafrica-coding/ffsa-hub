import { NextResponse } from "next/server";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import { isUuid, type Db } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { receiptFileDbError, signedReceiptPreview, type ReceiptFileRow } from "@/lib/departments/receipt-preview";

export const dynamic = "force-dynamic";

/**
 * GET /api/departments/[slug]/receipts/[id]/file-url — 60s signed preview URL.
 * Allowed: the receipt's submitter, a department leader / budget manager (canEditBudget), or finance readers.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!isUuid(id)) return NextResponse.json({ error: "Invalid receipt id" }, { status: 400 });

  const admin = opened.admin as unknown as Db;
  const { data, error } = await admin
    .from("department_receipts")
    .select("id, department_id, submitted_by, source_channel, storage_path")
    .eq("id", id)
    .eq("department_id", opened.department.id)
    .maybeSingle();
  if (error) return receiptFileDbError(error);
  if (!data) return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  const receipt = data as ReceiptFileRow & { id: string; department_id: string; submitted_by: string };

  let allowed = receipt.submitted_by === opened.userId || opened.access.canEditBudget === true;
  if (!allowed) {
    const fin = await openFinance("read");
    allowed = isFinanceOpen(fin) && fin.isFinanceReader;
  }
  if (!allowed) return NextResponse.json({ error: "You cannot view this receipt file" }, { status: 403 });

  return signedReceiptPreview(admin, receipt);
}
