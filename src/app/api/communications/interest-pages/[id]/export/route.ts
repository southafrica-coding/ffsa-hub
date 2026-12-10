import { NextResponse } from "next/server";
import { interestAdminGuard, NO_STORE } from "@/lib/interest/route-guard";
import { exportSignups } from "@/lib/interest/admin";

// GET /api/communications/interest-pages/:id/export → text/csv, one column per question.

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  const r = await exportSignups(g.store, id);
  if (!r.ok) return NextResponse.json(r.result.body, { status: r.result.status, headers: NO_STORE });
  return new NextResponse(r.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${r.filename}"`,
      ...NO_STORE,
    },
  });
}
