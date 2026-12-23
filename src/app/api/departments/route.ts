import { NextResponse } from "next/server";
import { loadViewerAccessContext, wantsViewerContext } from "@/lib/departments/internal/access-context-load";
import { loadDepartmentsIndexForViewer, viewerResponse } from "@/lib/departments/viewer";
import { createClient } from "@/lib/supabase/server";

// GET /api/departments — homes the caller can open, including budget-only.
// Inactive accounts and failed access lookups are 403. A home the caller
// cannot open is omitted, not 404'd from this list.
//
// Default body: bare DepartmentSummary[] (unchanged).
// ?include=viewerContext: { departments: DepartmentSummary[], viewerContext }.
// Contract: src/lib/departments/access-context-contract.ts.

export const dynamic = "force-dynamic";

export async function GET(request?: Request) {
  const supabase = await createClient();
  const result = await loadDepartmentsIndexForViewer(supabase);
  if (result.kind !== "ok" || !wantsViewerContext(request)) return viewerResponse(result);
  const viewerContext = await loadViewerAccessContext(supabase);
  return NextResponse.json({ departments: result.data, viewerContext });
}
