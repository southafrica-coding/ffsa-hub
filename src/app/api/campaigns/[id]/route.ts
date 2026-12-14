import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getCampaignById,
  updateCampaign,
  deleteCampaign,
  setCampaignLabels,
  setCampaignContacts,
} from "@/services/campaigns";
import {
  renderCampaignHtml,
  type CampaignBody,
} from "@/lib/campaigns/blocks";
import { getEffectiveBrand } from "@/services/brand";
import { dailySendCapTooHigh, normalizeDailySendCap } from "@/services/campaign-pace";
import { getAuthedUser, canManageComms } from "@/lib/api-auth";
import type { Json } from "@/types/database";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const { data, error } = await getCampaignById(supabase, id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
  return NextResponse.json({ campaign: data });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await canManageComms(supabase, user.id))) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  const existing = await getCampaignById(supabase, id);
  if (!existing.data) {
    return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
  }
  if (existing.data.status === "sent" || existing.data.status === "sending") {
    return NextResponse.json(
      { error: "A sent campaign can no longer be edited" },
      { status: 409 }
    );
  }

  let body: {
    name?: string;
    subject?: string;
    preview_text?: string | null;
    body_source?: CampaignBody;
    label_ids?: string[];
    /** Hand-picked contacts (migration 234) — the full set, replaced. */
    contact_ids?: string[];
    sending_identity_id?: string;
    scheduled_at?: string | null;
    status?: string;
    /** Migration 521. Null clears the cap. A numeric string is accepted from JSON. */
    daily_send_cap?: number | string | null;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  if (body.name !== undefined) patch.name = body.name.trim();
  if (body.subject !== undefined) patch.subject = body.subject;
  if (body.preview_text !== undefined) patch.preview_text = body.preview_text;
  if (body.sending_identity_id !== undefined)
    patch.sending_identity_id = body.sending_identity_id;
  if (body.scheduled_at !== undefined) patch.scheduled_at = body.scheduled_at;
  if (body.status !== undefined) patch.status = body.status;
  if (body.daily_send_cap !== undefined) {
    if (dailySendCapTooHigh(body.daily_send_cap)) {
      return NextResponse.json(
        { error: "Daily send cap cannot be more than 100000." },
        { status: 400 }
      );
    }
    const cap = normalizeDailySendCap(body.daily_send_cap);
    if (body.daily_send_cap != null && body.daily_send_cap !== "" && cap == null) {
      return NextResponse.json(
        { error: "Daily send cap must be a whole number from 1 to 100000, or blank." },
        { status: 400 }
      );
    }
    patch.daily_send_cap = cap;
  }

  if (body.body_source !== undefined) {
    patch.body_source = body.body_source as unknown as Json;
    const identityId =
      body.sending_identity_id ?? existing.data.sending_identity_id ?? null;
    const brand = await getEffectiveBrand(supabase, identityId);
    patch.body_html = renderCampaignHtml(body.body_source, {
      previewText: body.preview_text ?? existing.data.preview_text ?? undefined,
      brand,
    });
  }

  const hasLabelIds = Array.isArray(body.label_ids);
  const hasContactIds = Array.isArray(body.contact_ids);
  if (Object.keys(patch).length === 0 && !hasLabelIds && !hasContactIds) {
    return NextResponse.json({ error: "No fields to update" }, { status: 400 });
  }

  let capNotSaved = false;
  if (Object.keys(patch).length > 0) {
    let { error } = await updateCampaign(
      supabase,
      id,
      patch as Parameters<typeof updateCampaign>[2]
    );
      if (error && missingDailyCapColumn(error) && "daily_send_cap" in patch) {
        capNotSaved = true;
        const rest = { ...patch };
        delete rest.daily_send_cap;
      if (Object.keys(rest).length > 0) {
        const retry = await updateCampaign(
          supabase,
          id,
          rest as Parameters<typeof updateCampaign>[2]
        );
        error = retry.error;
      } else {
        error = null;
      }
    }
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (hasLabelIds) {
    const setRes = await setCampaignLabels(supabase, id, body.label_ids!);
    if (setRes.error) {
      return NextResponse.json({ error: setRes.error.message }, { status: 500 });
    }
  }

  if (hasContactIds) {
    const setRes = await setCampaignContacts(supabase, id, body.contact_ids!, user.id);
    if (setRes.error) {
      return NextResponse.json({ error: setRes.error.message }, { status: 500 });
    }
  }

  const refreshed = await getCampaignById(supabase, id);
  return NextResponse.json({
    campaign: refreshed.data,
    ...(capNotSaved
      ? {
          warning:
            "The daily send cap was not saved. Migration 521 has not been applied yet.",
        }
      : {}),
  });
}

function missingDailyCapColumn(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const msg = error.message ?? "";
  return error.code === "42703" || /daily_send_cap/i.test(msg);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await canManageComms(supabase, user.id))) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  const { error } = await deleteCampaign(supabase, id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
