import { NextResponse } from "next/server";
import { badRequest, readJson, serverError } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import {
  RECEIPT_COLUMNS,

  isMissingTableError,
  mapReceiptRowToDto,
  summarizeReceipts,
  validateCreateReceiptPayload,
  type DepartmentReceiptRow,
} from "./_lib";
import { hasExtras, parseReceiptExtras } from "./_extras";
import {
  RECEIPT_COLUMNS_545,
  isMissingSchemaError,
  isReceiptStatus545,
  loadSplits,
  loadUserNames,
  receiptToDto545,
  writeReceiptAudit,
  type ReceiptRow545,
  type SplitRow,
} from "@/lib/departments/receipts-545";
import { findPotentialDuplicate, hubReceiptPathOwned } from "@/lib/departments/receipt-files";
import { mappingToDto, suggestXeroMapping } from "@/lib/departments/receipt-xero-mapping-data";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

function receiptsDbError(error: unknown) {
  if (isMissingTableError(error) || isMissingSchemaError(error)) return NextResponse.json({ error: "Department receipts are not set up yet" }, { status: 503 });
  return serverError(error);
}

export async function GET(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const categoryParam = url.searchParams.get("category")?.trim() || null;
  const mineOnly = url.searchParams.get("mine") === "true";
  if (statusParam && !isReceiptStatus545(statusParam)) {
    return badRequest("status must be needs_info, submitted, approved, synced_xero, or rejected");
  }

  const canReviewAll = opened.access.canSeeBudget || opened.access.canEditBudget;
  const list = (columns: string) => {
    let query = opened.admin
      .from("department_receipts")
      .select(columns)
      .eq("department_id", opened.department.id)
      .order("receipt_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (!canReviewAll || mineOnly) query = query.eq("submitted_by", opened.userId);
    if (statusParam) query = query.eq("status", statusParam);
    if (categoryParam) query = query.eq("category", categoryParam);
    return query;
  };

  const department = { id: opened.department.id, slug: opened.department.slug, name: opened.department.name };
  const full = await list(RECEIPT_COLUMNS_545);
  const fullCode = (full.error as { code?: string } | null)?.code;
  if (full.error && isMissingSchemaError(full.error) && fullCode !== "42P01" && fullCode !== "PGRST205") {
    // 545 not applied yet: fall back to the #903 shape.
    const legacy = await list(RECEIPT_COLUMNS);
    if (legacy.error) return receiptsDbError(legacy.error);
    const rows = (legacy.data ?? []) as DepartmentReceiptRow[];
    const names = await loadUserNames(opened.admin, rows.map((r) => r.submitted_by));
    return NextResponse.json({
      department,
      canReview: opened.access.canEditBudget,
      receipts: rows.map((r) => mapReceiptRowToDto(r, names)),
      summary: summarizeReceipts(rows),
      schema: "537",
    });
  }
  if (full.error) return receiptsDbError(full.error);

  const rows = (full.data ?? []) as ReceiptRow545[];
  const [names, splitRes] = await Promise.all([
    loadUserNames(opened.admin, rows.map((r) => r.submitted_by)),
    loadSplits(opened.admin, rows.map((r) => r.id)),
  ]);
  // Splits are optional detail: if the 545 splits table is missing, list without them.
  const splitsByReceipt = splitRes.error ? new Map<string, never[]>() : splitRes.splits;
  const byStatus: Record<string, number> = { needs_info: 0, submitted: 0, approved: 0, synced_xero: 0, rejected: 0 };
  let totalAmountCents = 0;
  for (const row of rows) {
    totalAmountCents += Number(row.amount_cents);
    if (row.status in byStatus) byStatus[row.status] += 1;
  }
  return NextResponse.json({
    department,
    canReview: opened.access.canEditBudget,
    receipts: rows.map((r) => receiptToDto545(r, names, splitsByReceipt.get(r.id) ?? [])),
    summary: { totalCount: rows.length, totalAmountCents, byStatus },
    schema: "545",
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
  const body = parsed.value as Record<string, unknown>;

  const base = {
    department_id: opened.department.id,
    submitted_by: opened.userId,
    amount_cents: validated.data.amountCents,
    merchant: validated.data.merchant,
    receipt_date: validated.data.receiptDate,
    storage_path: validated.data.storagePath,
    category: validated.data.category,
    status: "submitted",
    xero_ref: null,
  };

  // 545 v2 (Hub Review #909 M1): the path must belong to this submitter in this department.
  if (!hubReceiptPathOwned(validated.data.storagePath, opened.department.id, opened.userId)) {
    return NextResponse.json(
      { error: "storagePath must be under <departmentId>/<your user id>/ or <your user id>/" },
      { status: 403 }
    );
  }

  const extrasRes = parseReceiptExtras(body, validated.data.amountCents, opened.department.id);
  if (!extrasRes.ok) return badRequest(extrasRes.error);
  const extras = extrasRes.data;

  if (!hasExtras(body)) {
    const { data: inserted, error } = await opened.admin.from("department_receipts").insert(base).select(RECEIPT_COLUMNS).single();
    if (error || !inserted) return receiptsDbError(error);
    const names = await loadUserNames(opened.admin, [opened.userId]);
    return NextResponse.json({ receipt: mapReceiptRowToDto(inserted as DepartmentReceiptRow, names) }, { status: 201 });
  }

  // 545 path.
  if (extras.budgetLineId) {
    const { data: line, error } = await opened.admin
      .from("department_budget_lines").select("id, department_id").eq("id", extras.budgetLineId).maybeSingle();
    if (error) return receiptsDbError(error);
    if (!line || line.department_id !== opened.department.id) return badRequest("budgetLineId must be a budget line of this department");
  }
  if (extras.paymentCardId) {
    const { data: card, error } = await opened.admin.from("base_payment_cards").select("id, is_active").eq("id", extras.paymentCardId).maybeSingle();
    if (error) return receiptsDbError(error);
    if (!card || card.is_active === false) return badRequest("paymentCardId must be an active base card");
  }

  const dup = await findPotentialDuplicate(opened.admin, {
    fileSha256: extras.fileSha256,
    merchant: validated.data.merchant,
    amountCents: validated.data.amountCents,
    receiptDate: validated.data.receiptDate,
  });
  if (dup.error) return receiptsDbError(dup.error);

  const suggestion = await suggestXeroMapping(opened.admin, {
    departmentId: opened.department.id,
    departmentName: opened.department.name,
    budgetLineId: extras.budgetLineId ?? null,
    purchaseKind: extras.purchaseKind ?? null,
    vendor: validated.data.merchant,
    category: validated.data.category,
    paymentCardId: (extras.paymentMethod ?? "base_card") === "base_card" ? extras.paymentCardId ?? null : null,
  });
  if (suggestion.error) return receiptsDbError(suggestion.error);
  const m = suggestion.mapping;

  const paymentMethod = extras.paymentMethod ?? "base_card";
  const insertRow: Record<string, unknown> = {
    ...base,
    status: extras.status ?? "submitted",
    budget_line_id: extras.budgetLineId ?? null,
    payment_method: paymentMethod,
    payment_card_id: paymentMethod === "base_card" ? extras.paymentCardId ?? null : null,
    reimbursement_owed_to_user_id:
      paymentMethod === "personal_reimbursement" ? extras.reimbursementOwedToUserId ?? opened.userId : null,
    purchase_kind: extras.purchaseKind ?? null,
    file_sha256: extras.fileSha256 ?? null,
    potential_duplicate_of_id: dup.match?.id ?? null,
    ocr_extracted_json: extras.ocr ?? null,
    ocr_status: extras.ocr ? "done" : "skipped",
    notes: extras.notes ?? null,
    source_channel: "hub",
    xero_account_code: m?.xeroAccountCode ?? null,
    xero_tracking_category: m?.xeroTrackingCategory ?? null,
    xero_tracking_option: m?.xeroTrackingOption ?? null,
    xero_tax_type: m?.xeroTaxType ?? null,
    xero_mapping_source: m?.storedMappingSource ?? null,
  };

  const { data: inserted, error } = await opened.admin.from("department_receipts").insert(insertRow).select(RECEIPT_COLUMNS_545).single();
  if (error || !inserted) return receiptsDbError(error);
  const receipt = inserted as ReceiptRow545;

  let splits: SplitRow[] = [];
  if (extras.splits && extras.splits.length > 0) {
    const { error: splitErr } = await opened.admin.from("department_receipt_splits").insert(
      extras.splits.map((s, i) => ({
        receipt_id: receipt.id,
        department_id: s.departmentId,
        budget_line_id: s.budgetLineId,
        description: s.description,
        amount_cents: s.amountCents,
        sort_order: i,
      }))
    );
    if (splitErr) {
      await opened.admin.from("department_receipts").delete().eq("id", receipt.id);
      if ((splitErr as { code?: string }).code === "23514") return badRequest("Splits are invalid: check budget lines belong to their department and amounts add up");
      return receiptsDbError(splitErr);
    }
    splits = (await loadSplits(opened.admin, [receipt.id])).splits.get(receipt.id) ?? [];
  }
  if (dup.match) await writeReceiptAudit(opened.admin, receipt.id, opened.userId, "duplicate_flagged", { potential_duplicate_of_id: dup.match.id, reason: dup.match.reason });

  const names = await loadUserNames(opened.admin, [opened.userId]);
  return NextResponse.json(
    {
      receipt: receiptToDto545(receipt, names, splits),
      potentialDuplicate: dup.match ? { receiptId: dup.match.id, reason: dup.match.reason } : null,
      xeroSuggestion: mappingToDto(m),
    },
    { status: 201 }
  );
}

