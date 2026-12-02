import { attachHeldRoute } from "@/app/api/departments/[slug]/hulc/_lib/extras";

// HULC Follow-up API. Handlers live in _lib/extras.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; nightId: string; captureId: string }> };

export async function POST(request: Request, { params }: P) {
  const { slug, nightId, captureId } = await params;
  return attachHeldRoute(request, slug, nightId, captureId);
}
