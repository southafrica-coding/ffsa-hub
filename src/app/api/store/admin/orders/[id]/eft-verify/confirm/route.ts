import { NextResponse } from "next/server";
import { storeAdminClient } from "@/lib/store/db";
import { confirmEftReceived } from "@/lib/store/eft-verify";
import { requireStoreStaff } from "../../../../_guard";

// POST /api/store/admin/orders/[id]/eft-verify/confirm — Media saw an EFT
// that was paid on proof reflect in the bank. Marks it verified (once) and
// records the Xero payment when Finance has opted in (STORE_XERO_EFT_ACCOUNT_CODE).
// store.manage only, like Mark paid.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireStoreStaff("manage");
  if (!guard.ok) return guard.response;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  const result = await confirmEftReceived(storeAdminClient(), id, guard.userId);
  switch (result.outcome) {
    case "confirmed":
      return NextResponse.json({ success: true, outcome: "confirmed", xero: result.xero.outcome });
    case "already":
      return NextResponse.json({ success: true, outcome: "already" });
    case "not_found":
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    case "not_eligible":
      return NextResponse.json({ error: result.reason }, { status: 409 });
    case "unavailable":
      return NextResponse.json({ error: "EFT verification needs migration 519 on this database" }, { status: 503 });
    default:
      console.error("[store/admin/eft-verify/confirm]", id, result.error);
      return NextResponse.json({ error: "We couldn't confirm it. Try again." }, { status: 500 });
  }
}
