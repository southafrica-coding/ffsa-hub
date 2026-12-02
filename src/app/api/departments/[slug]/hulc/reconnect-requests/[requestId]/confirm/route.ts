import { confirmReconnectRoute } from "@/app/api/departments/[slug]/hulc/_lib/extras";

// HULC Follow-up API. Handlers live in _lib/extras.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; requestId: string }> };

export async function POST(request: Request, { params }: P) {
  const { slug, requestId } = await params;
  return confirmReconnectRoute(request, slug, requestId);
}
