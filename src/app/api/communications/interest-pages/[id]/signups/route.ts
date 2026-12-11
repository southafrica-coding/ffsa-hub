import { NextResponse } from "next/server";
import { interestAdminGuard, NO_STORE } from "@/lib/interest/route-guard";
import { listSignups } from "@/lib/interest/admin";

// GET /api/communications/interest-pages/:id/signups?limit=100&offset=0 (newest first)

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  const r = await listSignups(g.store, id, new URL(request.url).searchParams);
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}
