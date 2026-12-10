import { NextResponse } from "next/server";
import { interestAdminGuard, NO_STORE, readJson } from "@/lib/interest/route-guard";
import { reopenPage } from "@/lib/interest/admin";

// POST /api/communications/interest-pages/:id/reopen  body?: { closesAt?: string | null }

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Ctx) {
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  const r = await reopenPage(g.store, id, (await readJson(request)) ?? {}, g.userId);
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}
