import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyPrefsToken } from "@/lib/tokens/unsubscribe";
import { oneClickTokenFrom } from "@/lib/tokens/one-click-request";
import { recordConsentEvent, evidenceFromRequest } from "@/lib/consent/record";
import { previewWritesDisabled } from "@/lib/preview-writes";
import type { OneClickUnsubscribeResponse } from "@/lib/comms/contracts";

// RFC 8058 one-click unsubscribe — the URL in every campaign's
// List-Unsubscribe header (stream 0B, finding F1).
//
// POST /api/unsubscribe/one-click?token=<prefs token>
//   Gmail and Yahoo send `List-Unsubscribe=One-Click` as
//   application/x-www-form-urlencoded, with no cookies and no auth. The
//   signed token in the URL is the authorisation. The body is not required
//   to unsubscribe (RFC 8058 §3.2 lets the URI alone identify the request),
//   so a client that posts an empty or JSON body is honoured too.
//   Unsubscribes from everything (the mailbox button means "stop these
//   emails"); idempotent; 200 on success.
//
// GET (someone opened the header link in a browser) never unsubscribes —
// link scanners prefetch GETs — it redirects to the preferences page.

export const dynamic = "force-dynamic";

function tokenFrom(request: Request): string {
  return new URL(request.url).searchParams.get("token") ?? "";
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const t = tokenFrom(request);
  const dest = new URL("/preferences", url.origin);
  if (t) dest.searchParams.set("t", t);
  return NextResponse.redirect(dest, 303);
}

/** True when a unique-violation means "already unsubscribed". */
function isDuplicate(error: { code?: string } | null | undefined) {
  return error?.code === "23505";
}

export async function POST(request: Request) {
  const v = verifyPrefsToken(await oneClickTokenFrom(request));
  if (!v.valid || !v.contactId) {
    return NextResponse.json<OneClickUnsubscribeResponse>(
      { ok: false, error: "invalid_token" },
      { status: 400 }
    );
  }

  // Previews share the production database.
  if (previewWritesDisabled()) {
    return NextResponse.json(
      {
        error: "preview_writes_disabled",
        message: "This preview deployment cannot change subscriptions.",
      },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const contactId = v.contactId;

  const { data: existing } = await admin
    .from("unsubscribes")
    .select("id")
    .eq("contact_id", contactId)
    .is("label_id", null)
    .limit(1)
    .maybeSingle();

  let created = false;
  if (!existing) {
    // Global row (label_id NULL). The 046 partial unique index makes a
    // concurrent second POST fail with 23505, which is the same outcome.
    const { error } = await admin.from("unsubscribes").insert({
      contact_id: contactId,
      label_id: null,
      source: "email_footer",
      reason: "one-click unsubscribe (RFC 8058)",
    });
    if (error && !isDuplicate(error)) {
      return NextResponse.json({ ok: false, error: "unavailable" }, { status: 500 });
    }
    created = !error;
  }

  // ALWAYS run this (it is idempotent), even when the unsubscribes row
  // already exists: if an earlier attempt inserted the row and then died
  // before this update, the retry is what repairs marketing_status. The
  // workflow runner reads it. A failure here is a 500 so the mailbox
  // provider retries. Only 'subscribed' is touched — a bounced or already
  // unsubscribed contact keeps its status.
  const { error: statusErr } = await admin
    .from("contacts")
    .update({ marketing_status: "unsubscribed_all" })
    .eq("id", contactId)
    .eq("marketing_status", "subscribed");
  if (statusErr) {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 500 });
  }

  // The audit rows are written once, by the request that created the
  // unsubscribe; a retry or a second click must not duplicate them.
  if (created) {
    await admin.from("activity_events").insert({
      contact_id: contactId,
      event_type: "email_unsubscribed",
      related_campaign_id: v.campaignId ?? null,
      payload: { scope: "all", source: "one_click" },
    });
    await recordConsentEvent(admin, {
      contactId,
      kind: "unsubscribed",
      source: "email_footer",
      labelId: null,
      evidence: {
        ...evidenceFromRequest(request),
        campaignId: v.campaignId ?? null,
        note: "RFC 8058 one-click unsubscribe",
      },
    });
  }

  return NextResponse.json<OneClickUnsubscribeResponse>(
    { ok: true, scope: "all" },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
