import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isUuid } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { CARD_COLUMNS, cardDbError, cardToDto, parseCardBody, type CardRow } from "../_lib";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  if (!isUuid(id)) return notFound("Card not found");
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseCardBody(body.value, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const { data, error } = await admin.from("base_payment_cards").update(parsed.data).eq("id", id).select(CARD_COLUMNS);
  if (error) return cardDbError(error);
  const row = ((data ?? []) as CardRow[])[0];
  if (!row) return notFound("Card not found");
  return NextResponse.json({ card: cardToDto(row) });
}
