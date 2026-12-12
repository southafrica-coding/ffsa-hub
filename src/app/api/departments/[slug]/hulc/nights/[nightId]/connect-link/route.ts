import { getNightLinkRoute, postNightLinkRoute } from "@/app/api/departments/[slug]/hulc/_lib/extras";

// HULC Follow-up API. Handlers live in ../../../_lib/extras.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; nightId: string }> };

export async function GET(request: Request, { params }: P) {
  const { slug, nightId } = await params;
  return getNightLinkRoute(request, slug, nightId);
}

export async function POST(request: Request, { params }: P) {
  const { slug, nightId } = await params;
  return postNightLinkRoute(request, slug, nightId);
}
