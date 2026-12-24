import { NextResponse } from "next/server";
import { badRequest, serverError } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import { isMissingSchemaError, NOT_SET_UP } from "@/lib/departments/receipts-545";
import {
  departmentReceiptPath,
  findPotentialDuplicate,
  prepareReceiptFile,
  uploadReceiptObject,
} from "@/lib/departments/receipt-files";
import { extractReceipt } from "@/lib/departments/receipt-ocr";
import { mappingToDto, suggestXeroMapping } from "@/lib/departments/receipt-xero-mapping-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ slug: string }> };

/**
 * POST /api/departments/[slug]/receipts/upload — multipart/form-data with a
 * "file" part (JPEG, PNG, WebP, HEIC or PDF, max 20 MB). Stores the file in
 * the private department-receipts bucket at <department_id>/<uid>/<file>,
 * runs OCR (skipped when ANTHROPIC_API_KEY is unset) and checks duplicates.
 */
export async function POST(request: Request, { params }: Ctx) {
  const opened = await openDepartment((await params).slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!opened.access.canSeeDepartmentDetail) {
    return NextResponse.json({ error: "Only department members can upload receipts" }, { status: 403 });
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) return badRequest("Send the receipt as multipart/form-data");
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 21 * 1024 * 1024) {
    return NextResponse.json({ error: "Receipt files must be 20 MB or smaller" }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return badRequest("Invalid multipart/form-data body");
  }
  const file = form.get("file") ?? form.get("receipt");
  if (!file || typeof file === "string") return badRequest("Attach the receipt as the \"file\" field");

  const prepared = await prepareReceiptFile(Buffer.from(await file.arrayBuffer()));
  if (!prepared.ok) return NextResponse.json({ error: prepared.error }, { status: prepared.status });

  const storagePath = departmentReceiptPath(opened.department.id, opened.userId, file.name, prepared.contentType);
  const up = await uploadReceiptObject(opened.admin, storagePath, prepared.buffer, prepared.contentType);
  if (up.error) {
    if (isMissingSchemaError(up.error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
    return serverError(up.error);
  }

  const ocrOutcome = await extractReceipt(prepared.ocrBuffer, prepared.ocrContentType);
  const ocr = ocrOutcome.ocr;

  const dup = await findPotentialDuplicate(opened.admin, {
    fileSha256: prepared.sha256,
    merchant: ocr?.vendor ?? null,
    amountCents: ocr?.totalCents ?? null,
    receiptDate: ocr?.date ?? null,
  });
  if (dup.error && !isMissingSchemaError(dup.error)) console.error("[receipts/upload] duplicate check failed", dup.error);

  const suggestion = await suggestXeroMapping(opened.admin, {
    departmentId: opened.department.id,
    departmentName: opened.department.name,
    purchaseKind: ocr?.purchaseKind ?? null,
    vendor: ocr?.vendor ?? null,
  });

  return NextResponse.json(
    {
      storagePath,
      fileSha256: prepared.sha256,
      contentType: prepared.contentType,
      sizeBytes: prepared.buffer.length,
      potentialDuplicateOfId: dup.match?.id ?? null,
      potentialDuplicateReason: dup.match?.reason ?? null,
      ocr,
      ocrStatus: ocrOutcome.status,
      ...(ocrOutcome.reason ? { ocrReason: ocrOutcome.reason } : {}),
      xeroSuggestion: mappingToDto(suggestion.mapping),
    },
    { status: 201 }
  );
}
