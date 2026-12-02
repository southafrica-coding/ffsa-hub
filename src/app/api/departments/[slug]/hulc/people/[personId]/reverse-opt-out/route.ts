import { reverseOptOutRoute } from "@/app/api/departments/[slug]/hulc/_lib/people";

// HULC Follow-up API. Handlers live in ../../_lib/people.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; personId: string }> };

export async function POST(request: Request, { params }: P) {
  const { slug, personId } = await params;
  return reverseOptOutRoute(request, slug, personId);
}
