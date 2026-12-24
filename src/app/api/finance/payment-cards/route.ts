import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isUuid } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { CARD_COLUMNS, cardDbError, cardToDto, parseCardBody, type CardRow } from "./_lib";

export const dynamic = "force-dynamic";

/** GET ?includeInactive=true — active staff see active cards; finance can include inactive. */
export async function GET(request: Request) {
  const fin = await openFinance("staff");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const includeInactive = new URL(request.url).searchParams.get("includeInactive") === "true" && fin.isFinanceStaff;
  let q = admin.from("base_payment_cards").select(CARD_COLUMNS).order("label", { ascending: true });
  if (!includeInactive) q = q.eq("is_active", true);
  const { data, error } = await q;
  if (error) return cardDbError(error);
  return NextResponse.json({ cards: ((data ?? []) as CardRow[]).map(cardToDto), canManage: fin.isFinanceStaff });
}

export async function POST(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseCardBody(body.value, false);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await admin.from("base_payment_cards").insert({ ...parsed.data, created_by: fin.userId }).select(CARD_COLUMNS).single();
  if (error || !data) return cardDbError(error);
  return NextResponse.json({ card: cardToDto(data as CardRow) }, { status: 201 });
}

/** PATCH ?id= or { id, ...fields } */
export async function PATCH(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const body = await readJson(request);
  if (!body.ok || !body.value || typeof body.value !== "object") return badRequest("Invalid JSON body");
  const b = body.value as Record<string, unknown>;
  const id = (b.id ?? new URL(request.url).searchParams.get("id")) as unknown;
  if (!isUuid(id)) return badRequest("id is required");
  const parsed = parseCardBody(b, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await admin.from("base_payment_cards").update(parsed.data).eq("id", id).select(CARD_COLUMNS);
  if (error) return cardDbError(error);
  const row = ((data ?? []) as CardRow[])[0];
  if (!row) return notFound("Card not found");
  return NextResponse.json({ card: cardToDto(row) });
}
