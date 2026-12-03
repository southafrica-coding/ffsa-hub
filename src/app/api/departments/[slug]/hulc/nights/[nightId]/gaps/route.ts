import { explainGapRoute } from "@/app/api/departments/[slug]/hulc/_lib/handlers";

// HULC Follow-up API. Handlers and the gate live in ../_lib/handlers.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; nightId: string }> };

export async function POST(request: Request, { params }: P) {
  const { slug, nightId } = await params;
  return explainGapRoute(request, slug, nightId);
}
