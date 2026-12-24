import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, readJson, serverError } from "@/lib/departments/http";
import { isMissingSchemaError, NOT_SET_UP, optionalText, pick } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";

export const dynamic = "force-dynamic";

const COLS = "id, auto_approve_enabled, auto_approve_limit_cents, default_xero_tax_type, require_receipt_image_above_cents, updated_by, updated_at";

interface SettingsRow {
  id: string; auto_approve_enabled: boolean; auto_approve_limit_cents: number; default_xero_tax_type: string | null;
  require_receipt_image_above_cents: number; updated_by: string | null; updated_at: string | null;
}

function toDto(s: SettingsRow | null) {
  return {
    autoApproveEnabled: s?.auto_approve_enabled ?? false,
    autoApproveLimitCents: s?.auto_approve_limit_cents ?? 50000,
    defaultXeroTaxType: s?.default_xero_tax_type ?? null,
    requireReceiptImageAboveCents: s?.require_receipt_image_above_cents ?? 0,
    updatedBy: s?.updated_by ?? null,
    updatedAt: s?.updated_at ?? null,
  };
}

function dbError(error: unknown) {
  if (isMissingSchemaError(error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
  return serverError(error);
}

export async function GET(request: Request) {
  void request;
  const fin = await openFinance("read");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const { data, error } = await admin.from("finance_receipt_settings").select(COLS).eq("id", "default").maybeSingle();
  if (error) return dbError(error);
  return NextResponse.json({ settings: toDto(data as SettingsRow | null), canEdit: fin.isFinanceStaff });
}

export async function PATCH(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const body = await readJson(request);
  if (!body.ok || !body.value || typeof body.value !== "object") return badRequest("Invalid JSON body");
  const b = body.value as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const enabled = pick(b, "autoApproveEnabled", "auto_approve_enabled");
  if (enabled !== undefined) {
    if (typeof enabled !== "boolean") return badRequest("autoApproveEnabled must be true or false");
    patch.auto_approve_enabled = enabled;
  }
  const limit = pick(b, "autoApproveLimitCents", "auto_approve_limit_cents");
  if (limit !== undefined) {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 0 || n > 2_000_000_000) return badRequest("autoApproveLimitCents must be a whole number of cents, 0 or more");
    patch.auto_approve_limit_cents = n;
  }
  const tax = pick(b, "defaultXeroTaxType", "default_xero_tax_type");
  if (tax !== undefined) {
    const v = optionalText(tax, 50);
    if (!v.ok) return badRequest("defaultXeroTaxType must be 50 characters or fewer");
    patch.default_xero_tax_type = v.value;
  }
  const img = pick(b, "requireReceiptImageAboveCents", "require_receipt_image_above_cents");
  if (img !== undefined) {
    const n = Number(img);
    if (!Number.isInteger(n) || n < 0 || n > 2_000_000_000) return badRequest("requireReceiptImageAboveCents must be a whole number of cents, 0 or more");
    patch.require_receipt_image_above_cents = n;
  }
  if (Object.keys(patch).length === 0) return badRequest("Nothing to update");
  const { data, error } = await admin
    .from("finance_receipt_settings")
    .upsert({ id: "default", ...patch, updated_by: fin.userId }, { onConflict: "id" })
    .select(COLS)
    .single();
  if (error || !data) return dbError(error);
  return NextResponse.json({ settings: toDto(data as SettingsRow), canEdit: true });
}
