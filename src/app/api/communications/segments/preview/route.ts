import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthedUser, canManageComms, canViewContacts } from "@/lib/api-auth";
import { normalizeSegmentRules, previewSegment, supabaseSegmentSource } from "@/lib/comms/segment-preview";

export const dynamic = "force-dynamic";

// POST /api/communications/segments/preview — live audience count for an
// unsaved segment (#860/#863 conventions). Read-only: nothing is saved or sent.
//
// Body (either form):
//   { rule: <505 rule tree>, sampleSize?: 0..100 }
//   { rules: [<rule>, ...], match?: "all"|"any", sampleSize? }
//   { match?: "all"|"any", labelIds?, listIds?, statuses?, consentStatuses?, campuses?, countries?, sampleSize? }
//
// 200 { count, matchedCount, sampleContacts, excludedByConsentCount, excludedByConsent, rulesNormalized, usesPreviewOnlyLeaves }
// 400 { error, fieldErrors }   401 not signed in   403 no comms/contacts access
//
// Auth: cookie session or "Authorization: Bearer <supabase jwt>" (apps/mobile).
// Access: comms managers, or staff who can view contacts (the count is filtered
// by the caller's own contacts RLS either way).

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers: NO_STORE });
  const allowed = (await canManageComms(supabase, user.id)) || (await canViewContacts(supabase, user.id));
  if (!allowed) return NextResponse.json({ error: "Not authorized" }, { status: 403, headers: NO_STORE });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send a JSON body.", fieldErrors: { body: "Send a JSON body." } }, { status: 400, headers: NO_STORE });
  }
  const normalized = normalizeSegmentRules(body);
  if (!normalized.ok) {
    return NextResponse.json({ error: normalized.error, fieldErrors: normalized.fieldErrors }, { status: 400, headers: NO_STORE });
  }
  const rawSample = (body as { sampleSize?: unknown }).sampleSize;
  let sampleSize: number | undefined;
  if (rawSample !== undefined) {
    if (typeof rawSample !== "number" || !Number.isInteger(rawSample) || rawSample < 0 || rawSample > 100) {
      return NextResponse.json({ error: "sampleSize must be a whole number from 0 to 100.", fieldErrors: { sampleSize: "Use 0 to 100." } }, { status: 400, headers: NO_STORE });
    }
    sampleSize = rawSample;
  }

  try {
    const preview = await previewSegment(supabaseSegmentSource(supabase), normalized.rules, sampleSize);
    return NextResponse.json({ ...preview, usesPreviewOnlyLeaves: normalized.usesPreviewOnlyLeaves }, { headers: NO_STORE });
  } catch (err) {
    console.error("segment preview failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not count this segment." }, { status: 500, headers: NO_STORE });
  }
}
