import { NextResponse } from "next/server";
import { storeAdminClient } from "@/lib/store/db";
import { revokeEftOrder } from "@/lib/store/eft-verify";
import { requireStoreStaff } from "../../../../_guard";

// POST /api/store/admin/orders/[id]/eft-verify/revoke — the EFT behind a
// proof never arrived. Takes back the order's access (entitlements, codes,
// an unpacked fulfilment) and marks it unpaid. Pressing it twice is safe.
// store.manage only, like Mark paid. The UI asks for a confirm first.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireStoreStaff("manage");
  if (!guard.ok) return guard.response;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  const result = await revokeEftOrder(storeAdminClient(), id, guard.userId);
  switch (result.outcome) {
    case "revoked":
      return NextResponse.json({ success: true, outcome: "revoked", removed: result.removed });
    case "fulfilment_moved":
      return NextResponse.json({ error: `It's already ${result.status.replace(/_/g, " ")}. Sort this one out by hand.` }, { status: 409 });
    case "already":
      return NextResponse.json({ success: true, outcome: "already" });
    case "not_found":
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    case "not_eligible":
      return NextResponse.json({ error: result.reason }, { status: 409 });
    case "unavailable":
      return NextResponse.json({ error: "EFT verification needs migration 519 on this database" }, { status: 503 });
    default:
      console.error("[store/admin/eft-verify/revoke]", id, result.error);
      return NextResponse.json({ error: "Revoke didn't finish. The order is still open: open it and press Revoke there to finish." }, { status: 500 });
  }
}
