import { createRequest, listRequests } from "@/lib/departments/internal/requests-api";

// GET  /api/departments/[slug]/requests?status=&kind=&assigneeId=&scope=mine&limit=&offset=
// POST /api/departments/[slug]/requests  { kind?, title, details?, sourceRef?, techNeeds? }
// Department Service Desk. Contract: src/lib/departments/requests-contract.ts.

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return listRequests(request, (await params).slug);
}

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return createRequest(request, (await params).slug);
}
