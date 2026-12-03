import { assignRoute } from "@/app/api/departments/[slug]/hulc/_lib/handlers";

// HULC Follow-up API. Handlers and the gate live in ../_lib/handlers.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; personId: string }> };

export async function POST(request: Request, { params }: P) {
  const { slug, personId } = await params;
  return assignRoute(request, slug, personId);
}
