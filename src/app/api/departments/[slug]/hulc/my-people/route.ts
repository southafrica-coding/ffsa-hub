import { myPeopleRoute } from "@/app/api/departments/[slug]/hulc/_lib/extras";

// HULC Follow-up API. Handlers live in ../_lib/extras.ts.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: P) {
  return myPeopleRoute(request, (await params).slug);
}
