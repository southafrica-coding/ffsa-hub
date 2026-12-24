import { NextResponse } from "next/server";
import { BANK_FEED_SKIP_REASON, BANK_FEED_SKIP_STATUS } from "@/lib/finance/xero-receipt-drafts";
import { badRequest, notFound, readJson, serverError } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import {
  RECEIPT_COLUMNS,
  UUID_RE,
  isMissingTableError,
  mapReceiptRowToDto,
  maybeCreateXeroReceiptDraft,
  type DepartmentReceiptRow,
  type DepartmentReceiptStatus,
} from "../../_lib";

export const dynamic = "force-dynamic";

/** PATCH { decision: "approve" | "reject", note?, syncToXero? } — department leaders/admins only. */
export async function PATCH(request: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const opened = await openDepartment(slug, "budget");
  if (!isOpened(opened)) return opened.response;
  if (!opened.access.canEditBudget) {
    return NextResponse.json({ error: "Only department leaders can approve or reject receipts" }, { status: 403 });
  }
  if (!UUID_RE.test(id)) return notFound("Receipt not found");

  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return badRequest("Invalid JSON body");
  const body = parsed.value as Record<string, unknown>;
  const decision = body.decision;
  if (decision !== "approve" && decision !== "reject") return badRequest('decision must be "approve" or "reject"');
  const note = typeof body.note === "string" ? body.note.trim() || null : null;
  if (note && note.length > 500) return badRequest("note must be 500 characters or fewer");
  const syncToXero = body.syncToXero === true || body.sync_to_xero === true;

  const { data: existing, error: loadErr } = await opened.admin
    .from("department_receipts").select(RECEIPT_COLUMNS).eq("id", id).eq("department_id", opened.department.id).maybeSingle();
  if (loadErr) return isMissingTableError(loadErr) ? NextResponse.json({ error: "Department receipts are not set up yet" }, { status: 503 }) : serverError(loadErr);
  if (!existing) return notFound("Receipt not found");

  const receiptRow = existing as DepartmentReceiptRow;
  // Mirrors 537 department_receipts_review_guard(): a submitter cannot review
  // their own receipt. The service-role client bypasses that trigger, so check here.
  if (receiptRow.submitted_by === opened.userId) {
    return NextResponse.json({ error: "You cannot approve or reject a receipt you submitted" }, { status: 403 });
  }

  if (receiptRow.status !== "submitted") {
    return NextResponse.json({ error: `Receipt has already been ${receiptRow.status}` }, { status: 409 });
  }

  // Claim the decision first (status guard) so two reviewers cannot both decide.
  const claimedStatus: DepartmentReceiptStatus = decision === "approve" ? "approved" : "rejected";
  const decidedAt = new Date().toISOString();
  const { data: claimed, error: claimErr } = await opened.admin
    .from("department_receipts")
    .update({ status: claimedStatus, reviewed_by: opened.userId, reviewed_at: decidedAt, decision_note: note })
    .eq("id", id)
    .eq("department_id", opened.department.id)
    .eq("status", "submitted")
    .select(RECEIPT_COLUMNS);
  if (claimErr) return serverError(claimErr);
  let updated = ((claimed ?? []) as DepartmentReceiptRow[])[0];
  if (!updated) return NextResponse.json({ error: "Receipt was just decided by someone else" }, { status: 409 });

  const baseCard = await isBaseCardReceipt(opened.admin, id);
  const xero =
    decision === "approve" && syncToXero && baseCard
      ? {
          attempted: false,
          synced: false,
          skipped: BANK_FEED_SKIP_STATUS,
          xeroRef: null,
          xeroSyncStatus: BANK_FEED_SKIP_STATUS,
          xeroSkippedReason: BANK_FEED_SKIP_REASON,
          xeroSynced: false,
        }
      : decision === "approve"
      ? await maybeCreateXeroReceiptDraft({
          receipt: receiptRow,
          departmentSlug: opened.department.slug,
          departmentName: opened.department.name,
          syncToXero,
          note,
        })
      : { attempted: false, synced: false, skipped: "rejected", xeroRef: null };

  if (xero.synced && xero.xeroRef) {
    const { data: synced } = await opened.admin
      .from("department_receipts")
      .update({ status: "synced_xero", xero_ref: xero.xeroRef, xero_synced_at: new Date().toISOString() })
      .eq("id", id)
      .select(RECEIPT_COLUMNS)
      .single();
    if (synced) updated = synced as DepartmentReceiptRow;
  }

  return NextResponse.json({
    receipt: mapReceiptRowToDto(updated),
    decision: { action: decision, decidedBy: opened.userId, decidedAt, note },
    xero,
  });
}

/** True when the receipt was paid with a base card (545 payment_method). Missing column/schema -> false. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function isBaseCardReceipt(admin: { from: (t: string) => any }, receiptId: string): Promise<boolean> {
  try {
    const { data, error } = await admin.from("department_receipts").select("payment_method").eq("id", receiptId).maybeSingle();
    return !error && data?.payment_method === "base_card";
  } catch {
    return false;
  }
}
