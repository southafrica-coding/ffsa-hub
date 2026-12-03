import { inboxRoute } from "@/app/api/departments/[slug]/hulc/_lib/handlers";

// HULC Follow-up API. Handlers and the gate live in ../_lib/handlers.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: P) {
  return inboxRoute(request, (await params).slug);
}
