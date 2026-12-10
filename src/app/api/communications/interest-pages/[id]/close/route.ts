import { NextResponse } from "next/server";
import { interestAdminGuard, NO_STORE } from "@/lib/interest/route-guard";
import { closePage } from "@/lib/interest/admin";

// POST /api/communications/interest-pages/:id/close → stop taking sign-ups.

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Ctx) {
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  const r = await closePage(g.store, id, g.userId);
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}
