import { getAgreementRoute, postAgreementRoute } from "@/app/api/departments/[slug]/hulc/_lib/extras";

// HULC Follow-up API. Handlers live in ../_lib/extras.ts. Never behind the agreement gate.
export const dynamic = "force-dynamic";

type P = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: P) {
  return getAgreementRoute(request, (await params).slug);
}

export async function POST(request: Request, { params }: P) {
  return postAgreementRoute(request, (await params).slug);
}
