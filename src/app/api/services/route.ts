import { NextResponse } from "next/server";
import { loadViewerAccessContext, wantsViewerContext } from "@/lib/departments/internal/access-context-load";
import { loadServicesForViewer, viewerResponse } from "@/lib/departments/viewer";
import { createClient } from "@/lib/supabase/server";

// GET /api/services — bare HubService[].
// ?include=viewerContext: { services: HubService[], viewerContext }.
// Contract: src/lib/departments/access-context-contract.ts.

export const dynamic = "force-dynamic";

export async function GET(request?: Request) {
  const supabase = await createClient();
  const result = await loadServicesForViewer(supabase);
  if (result.kind !== "ok" || !wantsViewerContext(request)) return viewerResponse(result);
  const viewerContext = await loadViewerAccessContext(supabase);
  return NextResponse.json({ services: result.data, viewerContext });
}
