import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest } from "@/lib/departments/http";
import { RECEIPT_COLUMNS_545, isUuid, loadUserNames, type ReceiptRow545 } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { financeDbError } from "../receipts/_lib";

export const dynamic = "force-dynamic";

/**
 * GET /api/finance/reimbursements?status=owed|paid|all&userId=
 * Personal reimbursement receipts grouped by the staff member owed (default status=owed,
 * only approved / synced_xero receipts are payable).
 */
export async function GET(request: Request) {
  const fin = await openFinance("read");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "owed";
  if (!["owed", "paid", "all"].includes(status)) return badRequest("status must be owed, paid, or all");
  const userId = url.searchParams.get("userId");
  if (userId && !isUuid(userId)) return badRequest("userId must be a uuid");

  let q = admin
    .from("department_receipts")
    .select(RECEIPT_COLUMNS_545)
    .eq("payment_method", "personal_reimbursement")
    .in("status", ["approved", "synced_xero"])
    .order("receipt_date", { ascending: true });
  if (status !== "all") q = q.eq("reimbursement_status", status);
  if (userId) q = q.eq("reimbursement_owed_to_user_id", userId);
  const { data, error } = await q;
  if (error) return financeDbError(error);
  const rows = (data ?? []) as ReceiptRow545[];
  const names = await loadUserNames(admin, rows.map((r) => r.reimbursement_owed_to_user_id ?? r.submitted_by));

  const groups = new Map<string, { userId: string; name: string | null; owedCents: number; paidCents: number; receiptCount: number; receipts: unknown[] }>();
  for (const r of rows) {
    const uid = r.reimbursement_owed_to_user_id ?? r.submitted_by;
    const g = groups.get(uid) ?? { userId: uid, name: names.get(uid) ?? null, owedCents: 0, paidCents: 0, receiptCount: 0, receipts: [] };
    if (r.reimbursement_status === "paid") g.paidCents += Number(r.amount_cents);
    else g.owedCents += Number(r.amount_cents);
    g.receiptCount += 1;
    g.receipts.push({
      id: r.id,
      departmentId: r.department_id,
      merchant: r.merchant,
      receiptDate: r.receipt_date,
      amountCents: Number(r.amount_cents),
      status: r.status,
      reimbursementStatus: r.reimbursement_status,
      reimbursedAt: r.reimbursed_at,
      reimbursementReference: r.reimbursement_reference,
      submittedBy: r.submitted_by,
    });
    groups.set(uid, g);
  }
  const staff = [...groups.values()].sort((a, b) => b.owedCents - a.owedCents);
  return NextResponse.json({
    status,
    staff,
    totalOwedCents: staff.reduce((s, g) => s + g.owedCents, 0),
    canMarkPaid: fin.isFinanceStaff,
  });
}
