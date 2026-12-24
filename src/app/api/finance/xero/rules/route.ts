import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isUuid } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { RULE_COLUMNS, findMatchingRule, parseRuleBody, ruleDbError, ruleToDto, type RuleRow } from "./_lib";

export const dynamic = "force-dynamic";

/** GET ?departmentId= — active staff can read mapping rules. */
export async function GET(request: Request) {
  const fin = await openFinance("staff");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const dept = new URL(request.url).searchParams.get("departmentId");
  let q = admin.from("receipt_category_xero_rules").select(RULE_COLUMNS).order("purchase_kind", { ascending: true });
  if (dept) {
    if (!isUuid(dept)) return badRequest("departmentId must be a uuid");
    q = q.or(`department_id.eq.${dept},department_id.is.null`);
  }
  const { data, error } = await q;
  if (error) return ruleDbError(error);
  return NextResponse.json({ rules: ((data ?? []) as RuleRow[]).map(ruleToDto), canManage: fin.isFinanceStaff });
}

/** POST — finance staff. Upserts on (departmentId, purchaseKind, merchantPattern). */
export async function POST(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseRuleBody(body.value, false);
  if (!parsed.ok) return badRequest(parsed.error);
  const d = parsed.data;
  const existing = await findMatchingRule(admin, (d.department_id as string | null) ?? null, d.purchase_kind as string, (d.merchant_pattern as string | null) ?? null);
  if (existing.error) return ruleDbError(existing.error);
  if (existing.rule) {
    const { data, error } = await admin.from("receipt_category_xero_rules").update({ ...d, updated_by: fin.userId }).eq("id", existing.rule.id).select(RULE_COLUMNS).single();
    if (error || !data) return ruleDbError(error);
    return NextResponse.json({ rule: ruleToDto(data as RuleRow), created: false });
  }
  const { data, error } = await admin.from("receipt_category_xero_rules").insert({ ...d, updated_by: fin.userId }).select(RULE_COLUMNS).single();
  if (error || !data) return ruleDbError(error);
  return NextResponse.json({ rule: ruleToDto(data as RuleRow), created: true }, { status: 201 });
}

async function updateRule(admin: Parameters<typeof findMatchingRule>[0], id: string, raw: unknown) {
  const parsed = parseRuleBody(raw, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await admin.from("receipt_category_xero_rules").update(parsed.data).eq("id", id).select(RULE_COLUMNS);
  if (error) return ruleDbError(error);
  const row = ((data ?? []) as RuleRow[])[0];
  if (!row) return notFound("Rule not found");
  return NextResponse.json({ rule: ruleToDto(row) });
}

/** PATCH ?id= or { id, ...fields } */
export async function PATCH(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const body = await readJson(request);
  if (!body.ok || !body.value || typeof body.value !== "object") return badRequest("Invalid JSON body");
  const id = ((body.value as Record<string, unknown>).id ?? new URL(request.url).searchParams.get("id")) as unknown;
  if (!isUuid(id)) return badRequest("id is required");
  return updateRule(admin, id, body.value);
}

/** DELETE ?id= */
export async function DELETE(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const id = new URL(request.url).searchParams.get("id");
  if (!isUuid(id)) return badRequest("id is required");
  const { data, error } = await admin.from("receipt_category_xero_rules").delete().eq("id", id).select("id");
  if (error) return ruleDbError(error);
  if (!((data ?? []) as unknown[]).length) return notFound("Rule not found");
  return NextResponse.json({ success: true, deletedId: id });
}
