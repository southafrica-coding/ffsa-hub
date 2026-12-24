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
import { cashAccountCode } from "@/lib/finance/xero-receipt-drafts";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { applyFilters } from "../_lib";
import { loadSubmitterInfo, matchesReceiptSearch, parseSearchQuery } from "../_search";

export const dynamic = "force-dynamic";

/** The 17 Finance coding columns (live Xero audit, 24 Dec 2026). */
const EXPORT_HEADER_17 = [
  "Date",
  "Vendor",
  "Amount",
  "Currency",
  "Payment Method",
  "Card / Bank Account",
  "Department",
  "Xero Account Code",
  "Xero Account Name",
  "Tracking Category",
  "Tracking Option",
  "Tax Type",
  "Budget Line",
  "Reference",
  "Status",
  "Submitted By",
  "Receipt ID",
] as const;

const PAYMENT_LABEL: Record<string, string> = { base_card: "Base card", cash: "Cash", personal_reimbursement: "Personal reimbursement" };

const rand = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : (Number(cents) / 100).toFixed(2));

/** GET /api/finance/receipts/export.csv?from=&to=&departmentId=&status=&paymentMethod=&xeroSync=synced|not_synced&q= */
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

  const search = parseSearchQuery(url.searchParams.get("q"));
  if (!search.ok) return badRequest(search.error);

  let q = admin.from("department_receipts").select(RECEIPT_COLUMNS_545).order("receipt_date", { ascending: true }).limit(10000);
  q = applyFilters(q, { from, to, departmentId, status, paymentMethod, xeroSync });
  const { data, error } = await q;
  if (error) return isMissingSchemaError(error) ? NextResponse.json({ error: NOT_SET_UP }, { status: 503 }) : serverError(error);
  let rows = (data ?? []) as ReceiptRow545[];
  if (search.q) {
    const submitters = await loadSubmitterInfo(admin, rows.map((r) => r.submitted_by));
    const needle = search.q;
    rows = rows.filter((r) => matchesReceiptSearch(r, needle, submitters.get(r.submitted_by)));
  }
  const ids = rows.map((r) => r.id);
  const empty = { data: [], error: null };

  const [splitsRes, deptRes, cardsRes, linesRes, acctRes] = ids.length
    ? await Promise.all([
        admin.from("department_receipt_splits").select(SPLIT_COLUMNS).in("receipt_id", ids).order("sort_order", { ascending: true }),
        admin.from("staff_ministries").select("id, name"),
        admin.from("base_payment_cards").select("id, label, last4, xero_bank_account_code"),
        admin.from("department_budget_lines").select("id, name"),
        admin.from("xero_account_cache").select("code, name"),
      ])
    : [empty, empty, empty, empty, empty];
  const firstErr = splitsRes.error ?? deptRes.error ?? cardsRes.error ?? linesRes.error ?? acctRes.error;
  if (firstErr) return isMissingSchemaError(firstErr) ? NextResponse.json({ error: NOT_SET_UP }, { status: 503 }) : serverError(firstErr);

  const splits = new Map<string, SplitRow[]>();
  for (const s of (splitsRes.data ?? []) as SplitRow[]) splits.set(s.receipt_id, [...(splits.get(s.receipt_id) ?? []), s]);
  const deptName = new Map(((deptRes.data ?? []) as Array<{ id: string; name: string }>).map((d) => [d.id, d.name]));
  const cards = new Map(
    ((cardsRes.data ?? []) as Array<{ id: string; label: string; last4: string | null; xero_bank_account_code: string | null }>).map((c) => [c.id, c])
  );
  const lineName = new Map(((linesRes.data ?? []) as Array<{ id: string; name: string }>).map((l) => [l.id, l.name]));
  const acctName = new Map(((acctRes.data ?? []) as Array<{ code: string; name: string }>).map((a) => [a.code, a.name]));
  const names = await loadUserNames(admin, rows.map((r) => r.submitted_by));

  const cardLabel = (r: ReceiptRow545): string => {
    if (r.payment_method === "cash") {
      const code = cashAccountCode();
      const name = acctName.get(code) ?? (code === "5160" ? "CASHBOOK" : "");
      return name ? code + " " + name : code;
    }
    if (r.payment_method === "personal_reimbursement") return "Reimbursement";
    if (!r.payment_card_id) return "";
    const c = cards.get(r.payment_card_id);
    if (!c) return r.payment_card_id;
    const label = c.last4 ? c.label + " ••" + c.last4 : c.label;
    return c.xero_bank_account_code ? label + " (" + c.xero_bank_account_code + ")" : label;
  };

  const out: unknown[][] = [];
  for (const r of rows) {
    const rs = splits.get(r.id) ?? [];
    const reference = r.xero_ref || r.reimbursement_reference || "HUB-" + r.id.slice(0, 8).toUpperCase();
    const common = (amountCents: number, deptId: string, code: string | null, trackingOption: string | null, lineId: string | null) => [
      r.receipt_date,
      r.merchant,
      rand(amountCents),
      r.currency,
      PAYMENT_LABEL[r.payment_method] ?? r.payment_method,
      cardLabel(r),
      deptName.get(deptId) ?? deptId,
      code ?? "",
      code ? acctName.get(code) ?? "" : "",
      r.xero_tracking_category ?? "",
      trackingOption ?? "",
      r.xero_tax_type ?? "",
      lineId ? lineName.get(lineId) ?? lineId : "",
      reference,
      r.status,
      names.get(r.submitted_by) || r.submitted_by,
      r.id,
    ];
    if (!rs.length) {
      out.push(common(Number(r.amount_cents), r.department_id, r.xero_account_code, r.xero_tracking_option, r.budget_line_id));
    } else {
      // One row per split so each coded line keeps its own amount, department, code and budget line.
      for (const s of rs) {
        out.push(common(Number(s.amount_cents), s.department_id, s.xero_account_code ?? r.xero_account_code, s.xero_tracking_option ?? r.xero_tracking_option, s.budget_line_id));
      }
    }
  }
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(toCsv(EXPORT_HEADER_17, out), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="base-receipts-' + stamp + '.csv"',
      "Cache-Control": "no-store",
    },
  });
}
