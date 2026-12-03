import { createNightRoute, listNightsRoute } from "@/app/api/departments/[slug]/hulc/_lib/handlers";

// HULC Follow-up API. Handlers and the gate live in ../_lib/handlers.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: P) {
  return listNightsRoute(request, (await params).slug);
}

export async function POST(request: Request, { params }: P) {
  return createNightRoute(request, (await params).slug);
}
