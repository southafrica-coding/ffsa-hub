import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyPrefsToken } from "@/lib/tokens/unsubscribe";
import { oneClickTokenFrom } from "@/lib/tokens/one-click-request";
import { recordConsentEvent, evidenceFromRequest } from "@/lib/consent/record";
import { previewWritesDisabled } from "@/lib/preview-writes";
import type { OneClickUnsubscribeResponse } from "@/lib/comms/contracts";

// RFC 8058 one-click unsubscribe for campaign mail.
//
// POST /api/email/unsubscribe?t=<prefs token>
//   Gmail and Yahoo POST `List-Unsubscribe=One-Click` with no cookies.
//   The token is the same signed token the preferences page reads as `t`.
//   Unsubscribes from everything, stamps campaign_recipients.unsubscribed_at
//   when the token names a campaign, and returns 200. A repeat POST is a
//   no-op aside from repairing a half-finished earlier attempt.
//
// GET never unsubscribes (link scanners prefetch it). It opens preferences.

export const dynamic = "force-dynamic";

function tokenFrom(request: Request): string {
  return new URL(request.url).searchParams.get("t") ?? "";
}

function isDuplicate(error: { code?: string } | null | undefined) {
  return error?.code === "23505";
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const t = tokenFrom(request);
  const dest = new URL("/preferences", url.origin);
  if (t) dest.searchParams.set("t", t);
  return NextResponse.redirect(dest, 303);
}

export async function POST(request: Request) {
  const v = verifyPrefsToken(await oneClickTokenFrom(request));
  if (!v.valid || !v.contactId) {
    return NextResponse.json<OneClickUnsubscribeResponse>(
      { ok: false, error: "invalid_token" },
      { status: 400 }
    );
  }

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

  // Idempotent. A retry repairs marketing_status if the row was written
  // and the process died before this update. Only 'subscribed' is touched.
  const { error: statusErr } = await admin
    .from("contacts")
    .update({ marketing_status: "unsubscribed_all" })
    .eq("id", contactId)
    .eq("marketing_status", "subscribed");
  if (statusErr) {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 500 });
  }

  if (v.campaignId) {
    await admin
      .from("campaign_recipients")
      .update({ unsubscribed_at: new Date().toISOString() })
      .eq("campaign_id", v.campaignId)
      .eq("contact_id", contactId)
      .is("unsubscribed_at", null);
  }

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
