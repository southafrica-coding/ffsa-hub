import { NextResponse } from "next/server";
import { serverError } from "@/lib/departments/http";
import { isMissingSchemaError, NOT_SET_UP, optionalText, optionalUuid, pick, type Db } from "@/lib/departments/receipts-545";

export const RULE_COLUMNS = "id, department_id, purchase_kind, merchant_pattern, xero_account_code, xero_tracking_option, confidence, updated_by, created_at, updated_at";

export interface RuleRow {
  id: string; department_id: string | null; purchase_kind: string; merchant_pattern: string | null; xero_account_code: string;
  xero_tracking_option: string | null; confidence: number | string; updated_by: string | null; created_at: string | null; updated_at: string | null;
}

export function ruleToDto(r: RuleRow) {
  return {
    id: r.id,
    departmentId: r.department_id ?? null,
    purchaseKind: r.purchase_kind,
    merchantPattern: r.merchant_pattern ?? null,
    xeroAccountCode: r.xero_account_code,
    xeroTrackingOption: r.xero_tracking_option ?? null,
    confidence: Number(r.confidence),
    updatedBy: r.updated_by ?? null,
    createdAt: r.created_at ?? null,
    updatedAt: r.updated_at ?? null,
  };
}

export function ruleDbError(error: unknown) {
  if (isMissingSchemaError(error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
  const code = (error as { code?: string } | null)?.code;
  if (code === "23514" || code === "23503") return NextResponse.json({ error: "The rule values are not valid" }, { status: 400 });
  return serverError(error);
}

export function parseRuleBody(raw: unknown, partial: boolean): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Invalid JSON body" };
  const b = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const dept = pick(b, "departmentId", "department_id");
  if (dept !== undefined) {
    const v = optionalUuid(dept);
    if (!v.ok) return { ok: false, error: "departmentId must be a uuid or null (global rule)" };
    out.department_id = v.value;
  }
  const kind = pick(b, "purchaseKind", "purchase_kind");
  if (!partial || kind !== undefined) {
    const k = typeof kind === "string" ? kind.trim() : "";
    if (!k || k.length > 64) return { ok: false, error: "purchaseKind is required and must be 64 characters or fewer" };
    out.purchase_kind = k;
  }
  const mp = pick(b, "merchantPattern", "merchant_pattern");
  if (mp !== undefined) {
    const v = optionalText(mp, 200);
    if (!v.ok) return { ok: false, error: "merchantPattern must be 200 characters or fewer" };
    out.merchant_pattern = v.value;
  }
  const code = pick(b, "xeroAccountCode", "xero_account_code");
  if (!partial || code !== undefined) {
    const c = typeof code === "string" ? code.trim() : "";
    if (!c || c.length > 50) return { ok: false, error: "xeroAccountCode is required and must be 50 characters or fewer" };
    out.xero_account_code = c;
  }
  const tr = pick(b, "xeroTrackingOption", "xero_tracking_option");
  if (tr !== undefined) {
    const v = optionalText(tr, 200);
    if (!v.ok) return { ok: false, error: "xeroTrackingOption must be 200 characters or fewer" };
    out.xero_tracking_option = v.value;
  }
  if (b.confidence !== undefined) {
    const n = Number(b.confidence);
    if (!Number.isFinite(n) || n < 0 || n > 1) return { ok: false, error: "confidence must be between 0 and 1" };
    out.confidence = Math.round(n * 1000) / 1000;
  }
  if (partial && Object.keys(out).length === 0) return { ok: false, error: "Nothing to update" };
  return { ok: true, data: out };
}

/** Find an existing rule with the same scope + kind + merchant pattern (case-insensitive). */
export async function findMatchingRule(
  admin: Db,
  departmentId: string | null,
  purchaseKind: string,
  merchantPattern: string | null
): Promise<{ rule: RuleRow | null; error: unknown }> {
  let q = admin.from("receipt_category_xero_rules").select(RULE_COLUMNS);
  q = departmentId ? q.eq("department_id", departmentId) : q.is("department_id", null);
  const { data, error } = await q;
  if (error) return { rule: null, error };
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const hit = ((data ?? []) as RuleRow[]).find((r) => norm(r.purchase_kind) === norm(purchaseKind) && norm(r.merchant_pattern) === norm(merchantPattern));
  return { rule: hit ?? null, error: null };
}
