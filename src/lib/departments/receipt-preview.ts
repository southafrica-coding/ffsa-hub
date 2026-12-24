import { NextResponse } from "next/server";
import { RECEIPTS_BUCKET, isMissingSchemaError, NOT_SET_UP, type Db } from "@/lib/departments/receipts-545";
import { isSafeReceiptPath } from "@/lib/departments/receipt-files";

/** Signed preview URLs are short-lived. */
export const RECEIPT_PREVIEW_TTL_SECONDS = 60;

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heic",
  pdf: "application/pdf",
};

/** Basename of a storage path, without the upload route's "<uuid>-" / slack key prefixes when present. */
export function receiptFileName(storagePath: string): string {
  const base = storagePath.split("/").filter(Boolean).pop() ?? "receipt";
  return base || "receipt";
}

/** 537/545 have no mime_type column, so the type comes from the stored file extension. */
export function receiptMimeType(storagePath: string): string | null {
  const name = receiptFileName(storagePath);
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  return MIME_BY_EXT[name.slice(dot + 1).toLowerCase()] ?? null;
}

export function receiptFileDbError(error: unknown) {
  if (isMissingSchemaError(error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
  console.error("[receipts] file preview failed", error);
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}

/**
 * Build the 60-second signed preview response for a receipt row that the caller
 * is already allowed to see. Missing / unsafe storage paths return 404.
 */
export async function signedReceiptPreview(
  admin: Db,
  receipt: { storage_path: string | null } | null
): Promise<NextResponse> {
  const path = receipt?.storage_path ?? null;
  if (!receipt || !path || !isSafeReceiptPath(path)) return NextResponse.json({ error: "Receipt file not found" }, { status: 404 });
  const { data, error } = await admin.storage.from(RECEIPTS_BUCKET).createSignedUrl(path, RECEIPT_PREVIEW_TTL_SECONDS);
  if (error || !data?.signedUrl) {
    const msg = String((error as { message?: string } | null)?.message ?? "");
    if (/not.?found|does not exist|no such/i.test(msg)) return NextResponse.json({ error: "Receipt file not found" }, { status: 404 });
    if (isMissingSchemaError(error) || /bucket/i.test(msg)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
    console.error("[receipts] signed url failed", error);
    return NextResponse.json({ error: "Could not create a preview link" }, { status: 500 });
  }
  return NextResponse.json(
    { url: data.signedUrl, mimeType: receiptMimeType(path), fileName: receiptFileName(path), expiresInSeconds: RECEIPT_PREVIEW_TTL_SECONDS },
    { headers: { "Cache-Control": "no-store" } }
  );
}
