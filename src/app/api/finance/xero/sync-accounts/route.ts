import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { serverError } from "@/lib/departments/http";
import { isMissingSchemaError, NOT_SET_UP } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { syncXeroCaches } from "@/lib/finance/xero-cache-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** POST /api/finance/xero/sync-accounts — finance staff refresh the SA Xero caches. */
export async function POST(request: Request) {
  void request;
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const result = await syncXeroCaches(admin);
  if (!result.ok) {
    if (result.dbError) {
      if (isMissingSchemaError(result.dbError)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
      return serverError(result.dbError);
    }
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ success: true, region: "za", accounts: result.accounts, trackingOptions: result.trackingOptions, syncedAt: result.syncedAt });
}
