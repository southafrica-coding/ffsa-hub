import crypto from "node:crypto";
import { sniffReceiptBytes, type SniffedReceiptType } from "@/lib/slack/outreach/receipt-logic";
import { heicToJpeg, stripReceiptLocationMetadata } from "@/lib/slack/outreach/receipt-image";
import { addDays, MAX_RECEIPT_FILE_BYTES, RECEIPTS_BUCKET, type Db } from "./receipts-545";

export type ReceiptFileType = "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "application/pdf";

const ALLOWED: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"]);

/** Trust the bytes, never the declared MIME type. GIF is rejected (545 bucket does not allow it). */
export function sniffReceiptFile(bytes: Uint8Array): ReceiptFileType | null {
  const sniffed: SniffedReceiptType | null = sniffReceiptBytes(bytes);
  return sniffed && ALLOWED.has(sniffed) ? (sniffed as ReceiptFileType) : null;
}

export type PreparedReceiptFile =
  | { ok: true; buffer: Buffer; contentType: ReceiptFileType; sha256: string; originalType: ReceiptFileType; ocrBuffer: Buffer; ocrContentType: string }
  | { ok: false; status: 400 | 413 | 415; error: string };

const EXT: Record<ReceiptFileType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
};

export function extensionFor(type: ReceiptFileType): string {
  return EXT[type];
}

/**
 * Validate size + magic bytes, strip location metadata, convert HEIC to JPEG
 * when it can be decoded (the bucket accepts HEIC, so an undecodable HEIC is
 * stored as-is), and hash the stored bytes.
 */
export async function prepareReceiptFile(input: Buffer): Promise<PreparedReceiptFile> {
  if (input.length === 0) return { ok: false, status: 400, error: "The uploaded file is empty" };
  if (input.length > MAX_RECEIPT_FILE_BYTES) return { ok: false, status: 413, error: "Receipt files must be 20 MB or smaller" };
  const type = sniffReceiptFile(input);
  if (!type) return { ok: false, status: 415, error: "Receipt must be a JPEG, PNG, WebP or HEIC image, or a PDF" };

  let buffer = input;
  let contentType: ReceiptFileType = type;
  try {
    const stripped = await stripReceiptLocationMetadata(input, type);
    buffer = stripped.buffer;
    contentType = (ALLOWED.has(stripped.contentType) ? stripped.contentType : type) as ReceiptFileType;
  } catch {
    if (type === "image/heic") {
      try {
        buffer = await heicToJpeg(input);
        contentType = "image/jpeg";
      } catch {
        buffer = input;
        contentType = "image/heic";
      }
    }
  }
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  let ocrBuffer = buffer;
  let ocrContentType: string = contentType;
  if (contentType === "image/heic") {
    try {
      ocrBuffer = await heicToJpeg(buffer);
      ocrContentType = "image/jpeg";
    } catch {
      ocrContentType = "image/heic";
    }
  }
  return { ok: true, buffer, contentType, sha256, originalType: type, ocrBuffer, ocrContentType };
}

export function safeBaseName(name: string | null | undefined): string {
  const base = (name ?? "receipt").split(/[\\/]/).pop() ?? "receipt";
  const cleaned = base.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);
  return cleaned || "receipt";
}

/** 545 path rule: <department_id>/<uid>/<file>. */
export function departmentReceiptPath(departmentId: string, userId: string, originalName: string | null | undefined, type: ReceiptFileType): string {
  return `${departmentId}/${userId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeBaseName(originalName)}.${extensionFor(type)}`;
}

export async function uploadReceiptObject(admin: Db, path: string, buffer: Buffer, contentType: string): Promise<{ error: unknown }> {
  const { error } = await admin.storage.from(RECEIPTS_BUCKET).upload(path, buffer, { contentType, upsert: false });
  return { error };
}

export interface DuplicateMatch {
  id: string;
  reason: "same_file" | "same_vendor_amount";
}

/**
 * Duplicate check: same stored-file SHA-256, or same vendor (case-insensitive,
 * trimmed) and amount within ±2 days of the receipt date. Ignores rejected
 * receipts and the receipt itself.
 */
export async function findPotentialDuplicate(
  admin: Db,
  args: { fileSha256?: string | null; merchant?: string | null; amountCents?: number | null; receiptDate?: string | null; excludeId?: string | null }
): Promise<{ match: DuplicateMatch | null; error: unknown }> {
  if (args.fileSha256) {
    let q = admin.from("department_receipts").select("id").eq("file_sha256", args.fileSha256).neq("status", "rejected").order("created_at", { ascending: true }).limit(1);
    if (args.excludeId) q = q.neq("id", args.excludeId);
    const { data, error } = await q;
    if (error) return { match: null, error };
    if (data?.[0]?.id) return { match: { id: data[0].id, reason: "same_file" }, error: null };
  }
  const merchant = args.merchant?.trim();
  if (merchant && args.amountCents && args.receiptDate) {
    let q = admin
      .from("department_receipts")
      .select("id, merchant")
      .eq("amount_cents", args.amountCents)
      .gte("receipt_date", addDays(args.receiptDate, -2))
      .lte("receipt_date", addDays(args.receiptDate, 2))
      .neq("status", "rejected")
      .ilike("merchant", merchant.replace(/[%_\\]/g, (m) => "\\" + m))
      .limit(5);
    if (args.excludeId) q = q.neq("id", args.excludeId);
    const { data, error } = await q;
    if (error) return { match: null, error };
    const hit = ((data ?? []) as Array<{ id: string; merchant: string }>).find((r) => r.merchant.trim().toLowerCase() === merchant.toLowerCase());
    if (hit) return { match: { id: hit.id, reason: "same_vendor_amount" }, error: null };
  }
  return { match: null, error: null };
}

/** 545 v2 safe path: 1-500 chars, no leading/trailing '/', no '..', '//', backslash or control chars. */
export function isSafeReceiptPath(p: string): boolean {
  if (!p || p.length < 1 || p.length > 500) return false;
  if (p.startsWith("/") || p.endsWith("/")) return false;
  if (p.includes("..") || p.includes("//") || p.includes("\\")) return false;
  if (/[\u0000-\u001f\u007f]/.test(p)) return false;
  return true;
}

/** 545 v2 ownership for Hub receipts: <department_id>/<submitted_by>/... or <submitted_by>/... (case-insensitive). */
export function hubReceiptPathOwned(path: string, departmentId: string, submittedBy: string): boolean {
  if (!isSafeReceiptPath(path)) return false;
  const p = path.toLowerCase();
  const d = departmentId.toLowerCase();
  const u = submittedBy.toLowerCase();
  return p.startsWith(`${u}/`) || p.startsWith(`${d}/${u}/`);
}

/** 545 v2 Slack path: slack/<department_id>/<slack_file_id or message ts>-<filename>. */
export function slackReceiptPath(departmentId: string, key: string, originalName: string | null | undefined, type: ReceiptFileType): string {
  const k = key.replace(/[^A-Za-z0-9._-]+/g, "-");
  return `slack/${departmentId.toLowerCase()}/${k}-${crypto.randomUUID().slice(0, 8)}-${safeBaseName(originalName)}.${extensionFor(type)}`;
}

/** Slack receipt paths must sit under <department_id>/ or slack/<department_id>/. */
export function slackReceiptPathOwned(path: string, departmentId: string): boolean {
  if (!isSafeReceiptPath(path)) return false;
  const p = path.toLowerCase();
  const d = departmentId.toLowerCase();
  return p.startsWith(`${d}/`) || p.startsWith(`slack/${d}/`);
}

/** Move a Slack object to the new department's prefix when the department changes. */
export function slackReceiptPathForDepartment(path: string, departmentId: string): string {
  const parts = path.split("/");
  const file = parts[parts.length - 1];
  return `slack/${departmentId.toLowerCase()}/${file}`;
}
