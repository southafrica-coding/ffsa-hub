import { NextResponse } from "next/server";
import { parseOrdersQuery } from "@/lib/store/admin-orders";
import { listOrdersPage } from "@/services/store";
import { requireStoreStaff } from "../_guard";

// GET /api/store/admin/orders — the admin orders list, filtered and paged.
// Params and their exact semantics: src/lib/store/admin-orders.ts.
// 200 { orders, page, page_size, total, has_more }; 400 { error, code, field }.
export async function GET(request: Request) {
  const guard = await requireStoreStaff("view");
  if (!guard.ok) return guard.response;
  const parsed = parseOrdersQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, code: parsed.code, field: parsed.field }, { status: 400 });
  const { query } = parsed;

  const { data, error, count } = await listOrdersPage(guard.supabase, query);
  if (error) return NextResponse.json({ error: "We couldn't load the orders. Try again.", code: "db_error" }, { status: 500 });
  const total = count ?? 0;
  return NextResponse.json(
    { orders: data ?? [], page: query.page, page_size: query.pageSize, total, has_more: query.page * query.pageSize < total },
    { headers: { "Cache-Control": "no-store" } }
  );
}
