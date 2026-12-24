import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { prepareClaudeImage } from "@/lib/slack/outreach/receipt-image";
import { isIsoDate, type OcrStatus } from "./receipts-545";

const MODEL = process.env.DEPARTMENT_RECEIPTS_OCR_MODEL || "claude-opus-5-5";

export const BaseReceiptReadingSchema = z.object({
  is_receipt: z.boolean().describe("False if this is not a receipt, invoice or till slip at all."),
  vendor: z.string().nullable().describe("Shop or supplier name as printed."),
  date: z.string().nullable().describe("Transaction date as YYYY-MM-DD, or null if not shown."),
  total: z.number().nullable().describe("The final amount paid (grand total, including tax and tip)."),
  tax: z.number().nullable().describe("Tax/VAT amount if shown separately."),
  currency: z.string().nullable().describe("ISO 4217 currency code, e.g. ZAR. Infer from symbols or country if not printed."),
  line_items: z
    .array(
      z.object({
        description: z.string(),
        quantity: z.number().nullable(),
        amount: z.number().nullable().describe("Line total in the receipt currency."),
      })
    )
    .describe("Line items if legible, otherwise an empty list."),
  purchase_kind: z.string().nullable().describe("A few plain words for what was bought, e.g. 'Groceries' or 'Fuel'."),
  confidence: z.enum(["high", "medium", "low"]),
});

export interface ReceiptOcrLineItem {
  description: string;
  quantity: number | null;
  amountCents: number | null;
}

export interface ReceiptOcrResult {
  vendor: string | null;
  date: string | null;
  totalCents: number | null;
  taxCents: number | null;
  currency: string | null;
  lineItems: ReceiptOcrLineItem[];
  purchaseKind: string | null;
  confidence: number | null;
  isReceipt: boolean | null;
}

export interface ReceiptOcrOutcome {
  status: OcrStatus;
  ocr: ReceiptOcrResult | null;
  reason?: "not_configured" | "unsupported_type" | "error";
}

const CONFIDENCE: Record<"high" | "medium" | "low", number> = { high: 0.9, medium: 0.6, low: 0.3 };

export function toCents(amount: number | null | undefined): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

export function normalizeReading(r: z.infer<typeof BaseReceiptReadingSchema>): ReceiptOcrResult {
  const currency = r.currency?.trim().toUpperCase() ?? null;
  return {
    vendor: r.vendor?.trim() || null,
    date: isIsoDate(r.date) ? r.date : null,
    totalCents: toCents(r.total),
    taxCents: toCents(r.tax),
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    lineItems: (r.line_items ?? []).slice(0, 100).map((li) => ({
      description: li.description,
      quantity: li.quantity ?? null,
      amountCents: toCents(li.amount),
    })),
    purchaseKind: r.purchase_kind?.trim().slice(0, 64) || null,
    confidence: CONFIDENCE[r.confidence] ?? null,
    isReceipt: r.is_receipt,
  };
}

export function ocrConfigured(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY);
}

/**
 * Structured receipt extraction with Claude. Never throws: when
 * ANTHROPIC_API_KEY is not set it returns status "skipped", and on any
 * provider error it returns "failed", so uploads still succeed.
 */
export async function extractReceipt(
  bytes: Buffer,
  contentType: string,
  opts?: { timeoutMs?: number }
): Promise<ReceiptOcrOutcome> {
  if (!ocrConfigured()) return { status: "skipped", ocr: null, reason: "not_configured" };
  try {
    let block: Anthropic.ImageBlockParam | Anthropic.DocumentBlockParam;
    if (contentType === "application/pdf") {
      block = { type: "document", source: { type: "base64", media_type: "application/pdf", data: bytes.toString("base64") } };
    } else if (contentType === "image/jpeg" || contentType === "image/png" || contentType === "image/webp") {
      block = await prepareClaudeImage(bytes, async () => bytes);
    } else {
      return { status: "skipped", ocr: null, reason: "unsupported_type" };
    }
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: opts?.timeoutMs ?? 40_000, maxRetries: 1 });
    const res = await client.messages.parse({
      model: MODEL,
      max_tokens: 8000,
      output_config: { format: zodOutputFormat(BaseReceiptReadingSchema) },
      messages: [
        {
          role: "user",
          content: [
            block,
            { type: "text", text: "Extract the receipt details from this document. Use null for anything not shown. Do not guess amounts." },
          ],
        },
      ],
    });
    if (!res.parsed_output) return { status: "failed", ocr: null, reason: "error" };
    return { status: "done", ocr: normalizeReading(res.parsed_output) };
  } catch (err) {
    console.error("[receipts] OCR failed", err instanceof Error ? err.message : err);
    return { status: "failed", ocr: null, reason: "error" };
  }
}
