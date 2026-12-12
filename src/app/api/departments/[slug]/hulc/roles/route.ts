import { grantRoute, listGrantsRoute } from "@/app/api/departments/[slug]/hulc/_lib/roles";

// HULC Follow-up API. Handlers live in ../_lib/roles.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: P) {
  const { slug } = await params;
  return listGrantsRoute(request, slug);
}

export async function POST(request: Request, { params }: P) {
  const { slug } = await params;
  return grantRoute(request, slug);
}
