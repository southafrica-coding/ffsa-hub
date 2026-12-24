import { getStoredTokens, saveTokens, type XeroRegion } from "@/services/xero";
import type { Db } from "@/lib/departments/receipts-545";

// Draft Xero documents for approved Base receipts.
//   personal_reimbursement -> draft Bill (ACCPAY invoice, Status DRAFT)
//   cash                   -> Spend Money (BankTransactions Type SPEND, Status DRAFT) on 5160 CASHBOOK
//   base_card              -> never created: card spend is reconciled from the FNB bank feeds in Xero
// Only called when the approver passed syncToXero: true AND
// DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED === "true".

const XERO_API = "https://api.xero.com/api.xro/2.0";
const XERO_IDENTITY = "https://identity.xero.com/connect/token";

export interface XeroDraftLine {
  description: string;
  amountCents: number;
  accountCode: string;
  taxType?: string | null;
  trackingCategory?: string | null;
  trackingOption?: string | null;
}

export interface XeroDraftRequest {
  kind: "bill" | "spend_money";
  contactName: string;
  date: string; // YYYY-MM-DD
  reference: string;
  currency?: string | null;
  bankAccountCode?: string | null;
  bankAccountId?: string | null;
  lines: XeroDraftLine[];
}

export type XeroDraftResult =
  | { ok: true; xeroRef: string; kind: "bill" | "spend_money" }
  | { ok: false; error: string; skipped?: "feature_disabled" | "not_connected" | "token" };

export const BANK_FEED_SKIP_STATUS = "skipped_bank_feed";
export const BANK_FEED_SKIP_REASON =
  "Card spend is reconciled from FNB bank feeds in Xero; kept coded in Hub to avoid duplicate transactions.";
export const DEFAULT_CASH_ACCOUNT_CODE = "5160";

/** Xero bank account code used for cash receipts (5160 CASHBOOK unless overridden). */
export function cashAccountCode(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return env.DEPARTMENT_RECEIPTS_XERO_CASH_ACCOUNT_CODE?.trim() || DEFAULT_CASH_ACCOUNT_CODE;
}

export function xeroDraftsEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED === "true";
}

async function accessToken(admin: Db, region: XeroRegion): Promise<{ ok: true; accessToken: string; tenantId: string } | { ok: false; skipped: "not_connected" | "token"; error: string }> {
  const tokens = await getStoredTokens(admin, region);
  if (!tokens) return { ok: false, skipped: "not_connected", error: "The organisation is not connected to Xero." };
  if (new Date(tokens.expires_at).getTime() - 60_000 > Date.now()) {
    return { ok: true, accessToken: tokens.access_token, tenantId: tokens.tenant_id };
  }
  try {
    const res = await fetch(XERO_IDENTITY, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${process.env.XERO_CLIENT_ID ?? ""}:${process.env.XERO_CLIENT_SECRET ?? ""}`).toString("base64")}`,
      },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }),
    });
    if (!res.ok) return { ok: false, skipped: "token", error: "Xero would not renew the saved authorisation. Reconnect Xero." };
    const json = (await res.json()) as { access_token: string; refresh_token: string; expires_in?: number };
    // Xero rotates refresh tokens, so persist the new set exactly like services/xero.ts does.
    await saveTokens(admin, {
      tenant_id: tokens.tenant_id,
      tenant_name: tokens.tenant_name ?? undefined,
      access_token: json.access_token,
      refresh_token: json.refresh_token,
      expires_at: new Date(Date.now() + (json.expires_in ?? 1800) * 1000).toISOString(),
      token_set: json as unknown as Record<string, unknown>,
      connected_by: tokens.connected_by ?? undefined,
      region,
    });
    return { ok: true, accessToken: json.access_token, tenantId: tokens.tenant_id };
  } catch {
    return { ok: false, skipped: "token", error: "Could not refresh the Xero authorisation." };
  }
}

function lineItems(lines: XeroDraftLine[]) {
  return lines.map((l) => ({
    Description: l.description.slice(0, 4000),
    Quantity: 1,
    UnitAmount: Math.round(l.amountCents) / 100,
    AccountCode: l.accountCode,
    ...(l.taxType ? { TaxType: l.taxType } : {}),
    ...(l.trackingCategory && l.trackingOption ? { Tracking: [{ Name: l.trackingCategory, Option: l.trackingOption }] } : {}),
  }));
}

export function buildXeroDraftPayload(req: XeroDraftRequest): { endpoint: string; body: unknown } {
  if (req.kind === "bill") {
    return {
      endpoint: "Invoices",
      body: {
        Invoices: [
          {
            Type: "ACCPAY",
            Status: "DRAFT",
            Contact: { Name: req.contactName },
            Date: req.date,
            InvoiceNumber: req.reference,
            Reference: req.reference,
            ...(req.currency ? { CurrencyCode: req.currency } : {}),
            LineAmountTypes: "Inclusive",
            LineItems: lineItems(req.lines),
          },
        ],
      },
    };
  }
  return {
    endpoint: "BankTransactions",
    body: {
      BankTransactions: [
        {
          Type: "SPEND",
          // Always a draft: Xero would otherwise default bank transactions to AUTHORISED.
          Status: "DRAFT",
          Contact: { Name: req.contactName },
          Date: req.date,
          Reference: req.reference,
          ...(req.currency ? { CurrencyCode: req.currency } : {}),
          BankAccount: req.bankAccountId ? { AccountID: req.bankAccountId } : { Code: req.bankAccountCode },
          LineAmountTypes: "Inclusive",
          LineItems: lineItems(req.lines),
        },
      ],
    },
  };
}

export async function createXeroReceiptDraft(admin: Db, req: XeroDraftRequest, region: XeroRegion = "za"): Promise<XeroDraftResult> {
  if (!xeroDraftsEnabled()) return { ok: false, skipped: "feature_disabled", error: "Xero draft creation is disabled (DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED)." };
  if (req.lines.length === 0) return { ok: false, error: "No line items to send to Xero." };
  if (req.lines.some((l) => !l.accountCode)) return { ok: false, error: "Every line needs a Xero account code before syncing." };
  if (req.kind === "spend_money" && !req.bankAccountCode && !req.bankAccountId) {
    return { ok: false, error: "The base card has no Xero bank account set, so Spend Money cannot be created." };
  }
  const auth = await accessToken(admin, region);
  if (!auth.ok) return { ok: false, skipped: auth.skipped, error: auth.error };
  const { endpoint, body } = buildXeroDraftPayload(req);
  try {
    const res = await fetch(`${XERO_API}/${endpoint}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.accessToken}`, "xero-tenant-id": auth.tenantId, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: `Xero ${endpoint} failed (${res.status}): ${text.slice(0, 500)}` };
    const json = text ? JSON.parse(text) : {};
    const ref: string | undefined =
      req.kind === "bill" ? json.Invoices?.[0]?.InvoiceID : json.BankTransactions?.[0]?.BankTransactionID;
    if (!ref) return { ok: false, error: "Xero did not return an id for the created draft." };
    return { ok: true, xeroRef: ref, kind: req.kind };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Xero request failed" };
  }
}
