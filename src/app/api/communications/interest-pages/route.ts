import { NextResponse } from "next/server";
import {
  interestAdminGuard,
  interestPreviewWriteRefusal,
  NO_STORE,
  PREVIEW_ADMIN_MESSAGE,
  readJson,
} from "@/lib/interest/route-guard";
import { createPage, listPages } from "@/lib/interest/admin";

// /api/communications/interest-pages — Communications → Interest sign-up pages.
// GET  → every page with its sign-up counts.
// POST InterestPageInput → create (src/lib/interest/contracts.ts).

export async function GET() {
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const r = await listPages(g.store);
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}

export async function POST(request: Request) {
  // Preview shares the prod DB: refuse before auth or any write.
  const preview = interestPreviewWriteRefusal(PREVIEW_ADMIN_MESSAGE);
  if (preview) return preview;
  const g = await interestAdminGuard();
  if ("error" in g) return g.error;
  const body = await readJson(request);
  if (body === undefined) {
    return NextResponse.json({ error: "invalid", message: "Invalid JSON" }, { status: 400 });
  }
  const r = await createPage(g.store, body, g.userId);
  return NextResponse.json(r.body, { status: r.status, headers: NO_STORE });
}
