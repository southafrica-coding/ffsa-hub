import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthedUser, canManageComms, COMMS_SEND_PERMS } from "@/lib/api-auth";
import { buildPreflight, isMissingColumnError, sastDayRange, trackingConfirmedOffFromEnv, type PreflightCampaign } from "@/lib/comms/preflight";

export const dynamic = "force-dynamic";

// GET /api/campaigns/[id]/preflight — read-only deliverability checklist before
// sending. Same access as sending (comms managers / send permissions).
//
// 200 PreflightResult { campaignId, status: pass|warn|fail, canSend, checks[], audience, tracking, checkedAt }
// 401 not signed in · 403 not allowed · 404 unknown campaign
//
// Nothing is written or sent. Handles a missing campaigns.daily_send_cap
// (migration 521 not merged yet) as "no cap".

const NO_STORE = { "Cache-Control": "no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

async function countRows(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count, error } = await q;
  if (error) throw new Error("count failed");
  return count ?? 0;
}

async function idsOf(admin: Client, table: string, column: string, campaignId: string, pick: string): Promise<string[]> {
  const out: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from(table).select(pick).eq(column, campaignId).order(pick, { ascending: true }).range(from, from + 999);
    if (error) throw new Error(table + " read failed");
    const rows = (data ?? []) as Array<Record<string, string>>;
    out.push(...rows.map((r) => r[pick]!));
    if (rows.length < 1000) break;
  }
  return out;
}

/** Distinct contacts reached by the campaign's labels or picks, before consent rules. */
async function candidateCount(admin: Client, campaignId: string, labelIds: string[]): Promise<number> {
  const set = new Set<string>(await idsOf(admin, "campaign_contacts", "campaign_id", campaignId, "contact_id"));
  for (let i = 0; i < labelIds.length; i += 50) {
    const chunk = labelIds.slice(i, i + 50);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from("contact_labels").select("contact_id, label_id").in("label_id", chunk).order("contact_id", { ascending: true }).order("label_id", { ascending: true }).range(from, from + 999);
      if (error) throw new Error("contact_labels read failed");
      const rows = (data ?? []) as Array<{ contact_id: string }>;
      rows.forEach((r) => set.add(r.contact_id));
      if (rows.length < 1000) break;
    }
  }
  return set.size;
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401, headers: NO_STORE });
  if (!(await canManageComms(supabase, user.id, COMMS_SEND_PERMS))) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403, headers: NO_STORE });
  }
  if (!UUID.test(id)) return NextResponse.json({ error: "Campaign not found" }, { status: 404, headers: NO_STORE });

  // Service role, only after the caller passed the send gate above: the same
  // client the send path uses, so the checklist sees exactly what a send sees.
  const admin = createAdminClient();
  try {
    const base = "id, status, subject, preview_text, sending_identity_id, sending_identities(from_email, from_name, reply_to, is_active, sending_domains(domain, spf_ok, dkim_ok, dmarc_ok, last_checked_at)), campaign_labels(label_id)";
    let dailyCapColumnPresent = true;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let { data, error }: { data: any; error: { code?: string; message?: string } | null } = await admin.from("campaigns").select(base + ", daily_send_cap").eq("id", id).maybeSingle();
    if (error && isMissingColumnError(error)) {
      dailyCapColumnPresent = false;
      ({ data, error } = await admin.from("campaigns").select(base).eq("id", id).maybeSingle());
    }
    if (error) throw new Error(error.message ?? "campaign read failed");
    const row = data;
    if (!row) return NextResponse.json({ error: "Campaign not found" }, { status: 404, headers: NO_STORE });

    const identityRaw = Array.isArray(row.sending_identities) ? row.sending_identities[0] : row.sending_identities;
    const domainRaw = identityRaw ? (Array.isArray(identityRaw.sending_domains) ? identityRaw.sending_domains[0] : identityRaw.sending_domains) : null;
    const labelIds = ((row.campaign_labels ?? []) as Array<{ label_id: string }>).map((l) => l.label_id);
    // S2: head count, not an embed (embeds stop at PostgREST's 1000-row default).
    const pickedCount = await countRows((admin as Client).from("campaign_contacts").select("contact_id", { count: "exact", head: true }).eq("campaign_id", id));
    const campaign: PreflightCampaign = {
      id: row.id,
      status: row.status,
      subject: row.subject,
      preview_text: row.preview_text,
      sending_identity_id: row.sending_identity_id,
      daily_send_cap: dailyCapColumnPresent ? row.daily_send_cap : null,
      labelCount: labelIds.length,
      pickedCount,
      identity: identityRaw
        ? {
            from_email: identityRaw.from_email ?? null,
            from_name: identityRaw.from_name ?? null,
            reply_to: identityRaw.reply_to ?? null,
            is_active: identityRaw.is_active ?? null,
            domain: domainRaw ?? null,
          }
        : null,
    };

    const now = new Date();
    const { start, end } = sastDayRange(now);
    const [audienceIncluded, candidates, alreadySent, sentToday] = await Promise.all([
      countRows(admin.from("v_campaign_audience").select("contact_id", { count: "exact", head: true }).eq("campaign_id", id)),
      candidateCount(admin, id, labelIds),
      countRows(admin.from("campaign_recipients").select("contact_id", { count: "exact", head: true }).eq("campaign_id", id).not("sent_at", "is", null)),
      countRows(admin.from("campaign_recipients").select("contact_id", { count: "exact", head: true }).eq("campaign_id", id).gte("sent_at", start.toISOString()).lt("sent_at", end.toISOString())),
    ]);

    const result = buildPreflight({
      campaign,
      audienceIncluded,
      audienceCandidates: Math.max(candidates, audienceIncluded),
      alreadySent,
      sentToday,
      dailyCapColumnPresent,
      trackingConfirmedOff: trackingConfirmedOffFromEnv(),
      unsubscribeSecretConfigured: Boolean(process.env.UNSUBSCRIBE_TOKEN_SECRET),
      now,
    });
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    console.error("campaign preflight failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not run the pre-flight check." }, { status: 500, headers: NO_STORE });
  }
}
