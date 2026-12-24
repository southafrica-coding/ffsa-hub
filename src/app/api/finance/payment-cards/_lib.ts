import { NextResponse } from "next/server";
import { serverError } from "@/lib/departments/http";
import { isMissingSchemaError, NOT_SET_UP, optionalText, optionalUuid, pick } from "@/lib/departments/receipts-545";

export const CARD_COLUMNS =
  "id, label, last4, bank_name, xero_bank_account_code, xero_bank_account_id, department_id, is_active, created_by, created_at, updated_at";

export interface CardRow {
  id: string; label: string; last4: string | null; bank_name: string | null; xero_bank_account_code: string | null;
  xero_bank_account_id: string | null; department_id: string | null; is_active: boolean; created_by: string | null;
  created_at: string | null; updated_at: string | null;
}

export function cardToDto(c: CardRow) {
  return {
    id: c.id,
    label: c.label,
    last4: c.last4 ?? null,
    bankName: c.bank_name ?? null,
    xeroBankAccountCode: c.xero_bank_account_code ?? null,
    xeroBankAccountId: c.xero_bank_account_id ?? null,
    departmentId: c.department_id ?? null,
    isActive: c.is_active ?? true,
    createdBy: c.created_by ?? null,
    createdAt: c.created_at ?? null,
    updatedAt: c.updated_at ?? null,
  };
}

export function cardDbError(error: unknown) {
  if (isMissingSchemaError(error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
  if ((error as { code?: string } | null)?.code === "23514") return NextResponse.json({ error: "The card values are not valid" }, { status: 400 });
  return serverError(error);
}

export function parseCardBody(raw: unknown, partial: boolean): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Invalid JSON body" };
  const b = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (!partial || b.label !== undefined) {
    const label = typeof b.label === "string" ? b.label.trim() : "";
    if (!label || label.length > 100) return { ok: false, error: "label is required and must be 100 characters or fewer" };
    out.label = label;
  }
  if (b.last4 !== undefined) {
    if (b.last4 === null || b.last4 === "") out.last4 = null;
    else if (typeof b.last4 === "string" && /^[0-9]{4}$/.test(b.last4)) out.last4 = b.last4;
    else return { ok: false, error: "last4 must be exactly 4 digits" };
  }
  const bank = pick(b, "bankName", "bank_name");
  if (bank !== undefined) {
    const v = optionalText(bank, 100);
    if (!v.ok) return { ok: false, error: "bankName must be 100 characters or fewer" };
    out.bank_name = v.value;
  }
  const code = pick(b, "xeroBankAccountCode", "xero_bank_account_code");
  if (code !== undefined) {
    const v = optionalText(code, 50);
    if (!v.ok) return { ok: false, error: "xeroBankAccountCode must be 50 characters or fewer" };
    out.xero_bank_account_code = v.value;
  }
  const xid = pick(b, "xeroBankAccountId", "xero_bank_account_id");
  if (xid !== undefined) {
    const v = optionalText(xid, 100);
    if (!v.ok) return { ok: false, error: "xeroBankAccountId must be 100 characters or fewer" };
    out.xero_bank_account_id = v.value;
  }
  const dept = pick(b, "departmentId", "department_id");
  if (dept !== undefined) {
    const v = optionalUuid(dept);
    if (!v.ok) return { ok: false, error: "departmentId must be a uuid or null" };
    out.department_id = v.value;
  }
  const active = pick(b, "isActive", "is_active");
  if (active !== undefined) {
    if (typeof active !== "boolean") return { ok: false, error: "isActive must be true or false" };
    out.is_active = active;
  }
  if (partial && Object.keys(out).length === 0) return { ok: false, error: "Nothing to update" };
  return { ok: true, data: out };
}
