import { NextResponse } from "next/server";
import {
  interestAdminGuard,
  interestPreviewWriteRefusal,
  NO_STORE,
  PREVIEW_ADMIN_MESSAGE,
  readJson,
} from "@/lib/interest/route-guard";
import { getPage, updatePage } from "@/lib/interest/admin";

// /api/communications/interest-pages/:id
// GET   → the page with counts.
// PATCH Partial<InterestPageInput> → edit (only the keys sent change).

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  const r = await getPage(g.store, id);
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}

export async function PATCH(request: Request, { params }: Ctx) {
  // Preview shares the prod DB: refuse before auth or any write.
  const preview = interestPreviewWriteRefusal(PREVIEW_ADMIN_MESSAGE);
  if (preview) return preview;
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  const body = await readJson(request);
  if (body === undefined) {
    return NextResponse.json({ error: "invalid", message: "Invalid JSON" }, { status: 400 });
  }
  const r = await updatePage(g.store, id, body, g.userId);
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}
