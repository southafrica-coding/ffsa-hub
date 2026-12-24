import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, serverError } from "@/lib/departments/http";
import {
  RECEIPT_COLUMNS_545,
  SPLIT_COLUMNS,
  isIsoDate,
  isMissingSchemaError,
  isPaymentMethod,
  isReceiptStatus545,
  isUuid,
  loadUserNames,
  toCsv,
  NOT_SET_UP,
  type ReceiptRow545,
  type SplitRow,
} from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { applyFilters } from "../_lib";

export const dynamic = "force-dynamic";

const HEADER = [
  "receipt_id", "department", "receipt_date", "merchant", "amount", "currency", "category", "purchase_kind", "status",
  "payment_method", "payment_card", "submitted_by", "source_channel", "budget_line", "split_department", "split_amount",
  "xero_account_code", "xero_tracking_category", "xero_tracking_option", "xero_tax_type", "xero_mapping_source",
  "xero_ref", "xero_synced_at", "reviewed_by", "reviewed_at", "decision_note", "potential_duplicate_of_id",
  "duplicate_dismissed", "reimbursement_status", "reimbursed_at", "reimbursement_reference", "file_sha256", "storage_path",
  "created_at", "audit_trail",
];

const rand = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : (Number(cents) / 100).toFixed(2));

/** GET /api/finance/receipts/export.csv?from=&to=&departmentId=&status=&paymentMethod=&xeroSync=synced|not_synced */
export async function GET(request: Request) {
  const fin = await openFinance("read");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) return badRequest("from and to must be YYYY-MM-DD dates");
  const departmentId = url.searchParams.get("departmentId");
  if (departmentId && !isUuid(departmentId)) return badRequest("departmentId must be a uuid");
  const status = url.searchParams.get("status");
  if (status && !isReceiptStatus545(status)) return badRequest("status is not valid");
  const paymentMethod = url.searchParams.get("paymentMethod");
  if (paymentMethod && !isPaymentMethod(paymentMethod)) return badRequest("paymentMethod must be base_card, cash, or personal_reimbursement");
  const xeroSync = url.searchParams.get("xeroSync");
  if (xeroSync && xeroSync !== "synced" && xeroSync !== "not_synced") return badRequest("xeroSync must be synced or not_synced");

  let q = admin.from("department_receipts").select(RECEIPT_COLUMNS_545).order("receipt_date", { ascending: true }).limit(10000);
  q = applyFilters(q, { from, to, departmentId, status, paymentMethod, xeroSync });
  const { data, error } = await q;
  if (error) return isMissingSchemaError(error) ? NextResponse.json({ error: NOT_SET_UP }, { status: 503 }) : serverError(error);
  const rows = (data ?? []) as ReceiptRow545[];
  const ids = rows.map((r) => r.id);

  const [splitsRes, auditRes, deptRes, cardsRes, linesRes] = ids.length
    ? await Promise.all([
        admin.from("department_receipt_splits").select(SPLIT_COLUMNS).in("receipt_id", ids).order("sort_order", { ascending: true }),
        admin.from("department_receipt_audit_log").select("receipt_id, actor_user_id, action, created_at").in("receipt_id", ids).order("created_at", { ascending: true }),
        admin.from("staff_ministries").select("id, name"),
        admin.from("base_payment_cards").select("id, label, last4"),
        admin.from("department_budget_lines").select("id, name"),
      ])
    : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
  const firstErr = splitsRes.error ?? auditRes.error ?? deptRes.error ?? cardsRes.error ?? linesRes.error;
  if (firstErr) return isMissingSchemaError(firstErr) ? NextResponse.json({ error: NOT_SET_UP }, { status: 503 }) : serverError(firstErr);

  const splits = new Map<string, SplitRow[]>();
  for (const s of (splitsRes.data ?? []) as SplitRow[]) splits.set(s.receipt_id, [...(splits.get(s.receipt_id) ?? []), s]);
  const audits = (auditRes.data ?? []) as Array<{ receipt_id: string; actor_user_id: string | null; action: string; created_at: string }>;
  const names = await loadUserNames(admin, [...rows.flatMap((r) => [r.submitted_by, r.reviewed_by]), ...audits.map((a) => a.actor_user_id)]);
  const auditByReceipt = new Map<string, string[]>();
  for (const a of audits) {
    const who = a.actor_user_id ? names.get(a.actor_user_id) || a.actor_user_id : "system";
    auditByReceipt.set(a.receipt_id, [...(auditByReceipt.get(a.receipt_id) ?? []), `${a.created_at} ${a.action} by ${who}`]);
  }
  const deptName = new Map(((deptRes.data ?? []) as Array<{ id: string; name: string }>).map((d) => [d.id, d.name]));
  const cardName = new Map(((cardsRes.data ?? []) as Array<{ id: string; label: string; last4: string | null }>).map((c) => [c.id, c.last4 ? `${c.label} ••${c.last4}` : c.label]));
  const lineName = new Map(((linesRes.data ?? []) as Array<{ id: string; name: string }>).map((l) => [l.id, l.name]));

  const out: unknown[][] = [];
  for (const r of rows) {
    const base = [
      r.id, deptName.get(r.department_id) ?? r.department_id, r.receipt_date, r.merchant, rand(r.amount_cents), r.currency, r.category, r.purchase_kind ?? "", r.status,
      r.payment_method, r.payment_card_id ? cardName.get(r.payment_card_id) ?? r.payment_card_id : "",
      names.get(r.submitted_by) || r.submitted_by, r.source_channel,
    ];
    const tail = [
      r.xero_tax_type ?? "", r.xero_mapping_source ?? "", r.xero_ref ?? "", r.xero_synced_at ?? "",
      r.reviewed_by ? names.get(r.reviewed_by) || r.reviewed_by : "", r.reviewed_at ?? "", r.decision_note ?? "",
      r.potential_duplicate_of_id ?? "", r.is_duplicate_dismissed ? "yes" : "no", r.reimbursement_status, r.reimbursed_at ?? "",
      r.reimbursement_reference ?? "", r.file_sha256 ?? "", r.storage_path, r.created_at ?? "", (auditByReceipt.get(r.id) ?? []).join(" | "),
    ];
    const rs = splits.get(r.id) ?? [];
    if (!rs.length) {
      out.push([...base, r.budget_line_id ? lineName.get(r.budget_line_id) ?? r.budget_line_id : "", "", "", r.xero_account_code ?? "", r.xero_tracking_category ?? "", r.xero_tracking_option ?? "", ...tail]);
    } else {
      for (const s of rs) {
        out.push([
          ...base,
          s.budget_line_id ? lineName.get(s.budget_line_id) ?? s.budget_line_id : "",
          deptName.get(s.department_id) ?? s.department_id,
          rand(s.amount_cents),
          s.xero_account_code ?? r.xero_account_code ?? "",
          r.xero_tracking_category ?? "",
          s.xero_tracking_option ?? r.xero_tracking_option ?? "",
          ...tail,
        ]);
      }
    }
  }
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(toCsv(HEADER, out), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="base-receipts-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
