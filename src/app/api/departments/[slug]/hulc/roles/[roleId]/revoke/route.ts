import { revokeRoute } from "@/app/api/departments/[slug]/hulc/_lib/roles";

// HULC Follow-up API. Handlers live in ../../../_lib/roles.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string; roleId: string }> };

export async function POST(request: Request, { params }: P) {
  const { slug, roleId } = await params;
  return revokeRoute(request, slug, roleId);
}
