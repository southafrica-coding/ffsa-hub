import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { storeAdminClient } from "@/lib/store/db";
import { getBuyer } from "@/lib/store/access";
import { issueCleanPdfDownload } from "@/lib/store/pdf-download";
import { bad } from "../../../_shared";

export const runtime = "nodejs";
export const maxDuration = 120;

// GET /api/store/library/[productId]/pdf — Buyers whose entitlement includes a PDF,
// signed in. Issues a clean low-res PDF (no watermark) and redirects to
// a short-lived signed URL. The source PDF is never served. Each
// entitlement gets 3 downloads; a slot is given back if the file can't
// be prepared. The same issue step is used by the email download link
// at /store/pdf (no sign-in, HMAC in the query).
export async function GET(_request: Request, { params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  const supabase = await createClient();
  const buyer = await getBuyer(supabase);
  if (!buyer) return bad("Sign in first", 401);

  const result = await issueCleanPdfDownload(storeAdminClient(), buyer, productId);
  if (!result.ok) {
    const status = result.reason === "exhausted" || result.reason === "unentitled" ? 403 : result.reason === "not-ready" ? 409 : 500;
    return bad(result.message, status);
  }
  return NextResponse.redirect(result.signedUrl, { status: 303, headers: { "Cache-Control": "no-store" } });
}
