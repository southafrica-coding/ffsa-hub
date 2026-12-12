import { unassignRoute } from "@/app/api/departments/[slug]/hulc/_lib/extras";

// HULC Follow-up API. Handlers live in ../../../_lib/extras.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; personId: string }> };

export async function POST(request: Request, { params }: P) {
  const { slug, personId } = await params;
  return unassignRoute(request, slug, personId);
}
