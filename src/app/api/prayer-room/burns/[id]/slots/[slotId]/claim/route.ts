import { handleSlotClaimRequest } from "../../../../_lib";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; slotId: string }> };

export async function POST(request: Request, { params }: Ctx) {
  const { id, slotId } = await params;
  return handleSlotClaimRequest(request, id, slotId);
}
export const PATCH = POST;
