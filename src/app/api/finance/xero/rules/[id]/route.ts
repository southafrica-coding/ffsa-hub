import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isUuid } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { RULE_COLUMNS, parseRuleBody, ruleDbError, ruleToDto, type RuleRow } from "../_lib";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Ctx) {
  const { id } = await params;
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  if (!isUuid(id)) return notFound("Rule not found");
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseRuleBody(body.value, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await admin.from("receipt_category_xero_rules").update(parsed.data).eq("id", id).select(RULE_COLUMNS);
  if (error) return ruleDbError(error);
  const row = ((data ?? []) as RuleRow[])[0];
  if (!row) return notFound("Rule not found");
  return NextResponse.json({ rule: ruleToDto(row) });
}

export async function DELETE(request: Request, { params }: Ctx) {
  void request;
  const { id } = await params;
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  if (!isUuid(id)) return notFound("Rule not found");
  const { data, error } = await admin.from("receipt_category_xero_rules").delete().eq("id", id).select("id");
  if (error) return ruleDbError(error);
  if (!((data ?? []) as unknown[]).length) return notFound("Rule not found");
  return NextResponse.json({ success: true, deletedId: id });
}
