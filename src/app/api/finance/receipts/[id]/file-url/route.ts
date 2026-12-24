import { createAdminClient } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { isUuid, type Db } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { receiptFileDbError, signedReceiptPreview, type ReceiptFileRow } from "@/lib/departments/receipt-preview";

export const dynamic = "force-dynamic";

/** GET /api/finance/receipts/[id]/file-url — 60s signed preview URL. Finance readers (dept_is_finance_reader) or staff. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fin = await openFinance("read");
  if (!isFinanceOpen(fin)) return fin.response;
  if (!isUuid(id)) return NextResponse.json({ error: "Invalid receipt id" }, { status: 400 });

  const admin = createAdminClient() as Db;
  const { data, error } = await admin.from("department_receipts").select("id, department_id, submitted_by, source_channel, storage_path").eq("id", id).maybeSingle();
  if (error) return receiptFileDbError(error);
  if (!data) return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  return signedReceiptPreview(admin, data as ReceiptFileRow);
}
