import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest } from "@/lib/departments/http";
import { isIsoDate, isPaymentMethod, isReceiptStatus545, isUuid, type ReceiptRow545 } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { RECEIPT_COLUMNS_545, applyFilters, decorateReceipts, financeDbError } from "../_lib";
import { loadSubmitterInfo, matchesReceiptSearch, parseSearchQuery } from "../_search";

export const dynamic = "force-dynamic";

const STAGES = ["needs_info", "submitted", "flagged", "approved", "synced_xero", "rejected"] as const;
type Stage = (typeof STAGES)[number];
const MAX_ROWS = 2000;

/**
 * GET /api/finance/receipts/funnel?stage=&departmentId=&from=&to=&paymentMethod=&q=&limit=&offset=
 * stage=all returns every stage, newest first (receipt_date DESC, created_at DESC).
 * q searches (case-insensitive, in memory) vendor, notes, decision note, submitter name/email and amount.
 * Stage counts across the funnel plus the filtered list with a budget-impact preview per receipt.
 * "flagged" = potential duplicate (not dismissed) or budget line over plan, among needs_info/submitted/approved.
 */
export async function GET(request: Request) {
  const fin = await openFinance("read");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const url = new URL(request.url);
  const stage = (url.searchParams.get("stage") ?? "submitted") as Stage | "all";
  if (stage !== "all" && !(STAGES as readonly string[]).includes(stage)) return badRequest(`stage must be one of ${STAGES.join(", ")}, or all`);
  const departmentId = url.searchParams.get("departmentId");
  if (departmentId && !isUuid(departmentId)) return badRequest("departmentId must be a uuid");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) return badRequest("from and to must be YYYY-MM-DD dates");
  const paymentMethod = url.searchParams.get("paymentMethod");
  if (paymentMethod && !isPaymentMethod(paymentMethod)) return badRequest("paymentMethod must be base_card, cash, or personal_reimbursement");
  const status = url.searchParams.get("status");
  if (status && !isReceiptStatus545(status)) return badRequest("status is not valid");
  const search = parseSearchQuery(url.searchParams.get("q"));
  if (!search.ok) return badRequest(search.error);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 100) || 100, 1), 500);
  const offset = Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0);

  let q = admin.from("department_receipts").select(RECEIPT_COLUMNS_545).order("receipt_date", { ascending: false }).order("created_at", { ascending: false }).limit(MAX_ROWS);
  q = applyFilters(q, { departmentId, from, to, paymentMethod, status });
  const { data, error } = await q;
  if (error) return financeDbError(error);
  let rows = (data ?? []) as ReceiptRow545[];
  if (search.q) {
    const submitters = await loadSubmitterInfo(admin, rows.map((r) => r.submitted_by));
    const q = search.q;
    rows = rows.filter((r) => matchesReceiptSearch(r, q, submitters.get(r.submitted_by)));
  }
  const dec = await decorateReceipts(admin, rows);
  if (dec.error) return financeDbError(dec.error);

  const counts: Record<Stage, { count: number; amountCents: number }> = {
    needs_info: { count: 0, amountCents: 0 },
    submitted: { count: 0, amountCents: 0 },
    flagged: { count: 0, amountCents: 0 },
    approved: { count: 0, amountCents: 0 },
    synced_xero: { count: 0, amountCents: 0 },
    rejected: { count: 0, amountCents: 0 },
  };
  dec.items.forEach((item) => {
    const s = item.status as Stage;
    if (counts[s]) {
      counts[s].count += 1;
      counts[s].amountCents += item.amountCents;
    }
    if (item.flagged && ["needs_info", "submitted", "approved"].includes(item.status)) {
      counts.flagged.count += 1;
      counts.flagged.amountCents += item.amountCents;
    }
  });

  const filtered = dec.items.filter((item) => {
    if (stage === "all") return true;
    if (stage === "flagged") return item.flagged && ["needs_info", "submitted", "approved"].includes(item.status);
    return item.status === stage;
  });
  return NextResponse.json({
    stage,
    q: search.q,
    counts: { ...counts, all: { count: rows.length, amountCents: rows.reduce((t, r) => t + Number(r.amount_cents), 0) } },
    receipts: filtered.slice(offset, offset + limit),
    page: { limit, offset, total: filtered.length },
    truncated: rows.length >= MAX_ROWS,
    canApprove: fin.isFinanceStaff,
  });
}
