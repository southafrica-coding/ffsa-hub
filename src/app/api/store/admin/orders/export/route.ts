import { NextResponse } from "next/server";
import { parseOrdersQuery } from "@/lib/store/admin-orders";
import { ordersCsv, type ExportRow } from "@/lib/store/orders-csv";
import { listOrdersForExport } from "@/services/store";
import { requireStoreStaff } from "../../_guard";

// GET /api/store/admin/orders/export — CSV of orders for packing and finance.
// Takes the list's filters (q, from, to, payment_method, status); page and
// page_size are validated but ignored, the export is every match (cap 5000).
export async function GET(request: Request) {
  const guard = await requireStoreStaff("view");
  if (!guard.ok) return guard.response;
  const parsed = parseOrdersQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, code: parsed.code, field: parsed.field }, { status: 400 });
  const { q, fromIso, toIso, paymentMethods, status } = parsed.query;
  const { data, error } = await listOrdersForExport(guard.supabase, { q, fromIso, toIso, paymentMethods, status });
  if (error) return new Response("We couldn't export the orders. Try again.", { status: 500 });
  return new Response(ordersCsv((data ?? []) as ExportRow[]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="store-orders-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
