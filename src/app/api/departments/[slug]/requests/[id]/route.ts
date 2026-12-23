import { patchRequest } from "@/lib/departments/internal/requests-api";

// PATCH /api/departments/[slug]/requests/[id]  { status?, assigneeId?, details?, techNeeds? }

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  return patchRequest(request, slug, id);
}
