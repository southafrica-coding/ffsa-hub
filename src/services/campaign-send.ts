import {
  renderCampaignHtml,
  renderCampaignText,
  type CampaignBody,
  type RenderOpts,
} from "@/lib/campaigns/blocks";
import { tagNewsletterLinks, tagNewsletterText } from "@/lib/campaigns/newsletter-utm";
import { createHash } from "node:crypto";
import { sendBatchViaResend, getEmailSendMode } from "@/lib/email/resend-send";
import { substituteFirstName, escapeHtml } from "@/lib/email/placeholders";
import { sendingBlockedReason, checkDomain } from "@/lib/email/dns-checks";
import { signPrefsToken } from "@/lib/tokens/unsubscribe";
import { getEffectiveBrand } from "@/services/brand";
import { planCampaignSend } from "@/services/campaign-pace";
import { plainSignatureSendError } from "@/lib/campaigns/plain-letter";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://www.ffsahub.com";

// ── Send pacing ─────────────────────────────────────────────
// Resend has no hourly quota, so a campaign goes out as fast as the batch
// endpoint allows: 100 recipients per request. One run (a composer call or a
// cron tick) sends up to MAX_PER_RUN, stopping early when it nears the
// function's time limit; the composer keeps calling until the audience is
// drained, and the cron resumes anything left over.
const RESEND_BATCH_SIZE = 100;
// Deliberately not read from CAMPAIGN_SEND_PER_RUN: prod may still carry the old
// Mailtrap-era value (50), which would quietly re-impose the drip.
export const MAX_PER_RUN = 2000;
const RUN_TIME_BUDGET_MS = 40_000;

export type BatchResult = {
  ok: boolean;
  error?: string;
  sent: number;
  failed: number;
  remaining: number;
  done: boolean;
  /** Set when the run stopped early because Resend said "try again later". */
  rateLimited?: boolean;
  /** Set when a daily cap stopped this run with people still waiting. */
  dailyCapReached?: boolean;
};

type LedgerMirror = {
  legacyId: string;
  toEmail: string;
  contactId: string;
  campaignId: string;
  campaignName: string;
  subject: string;
  identityId: string | null;
  status: "sent" | "failed";
  providerMessageId?: string | null;
  error?: string | null;
  sentAt: string | null;
};

/**
 * Mirror a campaign send into email_messages (migration 185).
 *
 * campaign_recipients remains the campaign sender's own book — v_campaign_stats
 * reads it and the resume logic keys off it — but the unified ledger is what
 * the person log (frame 29d) reads. Without this, every campaign sent after
 * 185's backfill would be missing from her history, which is precisely the
 * fragmentation 185 set out to end.
 *
 * legacy_table/legacy_id carry the campaign_recipients row id, so re-running
 * 185's backfill inserts nothing for rows already mirrored here.
 *
 * Best-effort, like the rest of the ledger: a logging failure must never break
 * or duplicate an actual send.
 */
async function mirrorToLedger(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  rows: LedgerMirror[]
) {
  if (rows.length === 0) return;
  try {
    await supabase.from("email_messages").insert(
      rows.map((m) => ({
        to_email: m.toEmail,
        contact_id: m.contactId,
        provider: "resend",
        provider_message_id: m.providerMessageId ?? null,
        category: "campaign",
        subject: m.subject,
        source_type: "campaign",
        source_id: m.campaignId,
        status: m.status,
        error: m.error ?? null,
        sent_at: m.sentAt,
        from_identity_id: m.identityId,
        // Plain words, naming the campaign — still legible on her record a
        // year from now, when the campaign itself may be long deleted.
        reason: `Campaign: ${m.campaignName}`,
        legacy_table: "campaign_recipients",
        legacy_id: m.legacyId,
      }))
    );
  } catch {
    // Deliberately silent: see the doc comment.
  }
}

/**
 * Fetch every row of a PostgREST query, paging past the default 1000-row cap.
 * `build(from, to)` must return a query with `.range(from, to)` applied AND a
 * stable `.order(<unique column>)` — without a deterministic order the page
 * boundaries drift between requests and rows are silently skipped or duplicated
 * (this once skipped ~1,452 recipients of a 7,000-person send).
 */
async function fetchAllRows<T>(
  build: (from: number, to: number) => Promise<{ data: T[] | null }>
): Promise<T[]> {
  const page = 1000;
  const all: T[] = [];
  for (let from = 0; ; from += page) {
    const { data } = await build(from, from + page - 1);
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < page) break;
  }
  return all;
}

/**
 * Per-recipient unsubscribe links. Both carry the same never-expiring signed
 * token (src/lib/tokens/unsubscribe.ts):
 * - prefsUrl: the visible footer link — the preferences page, where one
 *   button unsubscribes from everything.
 * - oneClickUrl: the List-Unsubscribe header target — the RFC 8058 POST
 *   endpoint Gmail and Yahoo call (/api/email/unsubscribe?t=…).
 */
export function unsubscribeLinksFor(contactId: string, campaignId: string) {
  const token = signPrefsToken(contactId, campaignId);
  const t = encodeURIComponent(token);
  return {
    prefsUrl: `${APP_URL}/preferences?t=${t}`,
    oneClickUrl: `${APP_URL}/api/email/unsubscribe?t=${t}`,
  };
}

/**
 * Why this person is getting the email, in plain words (POPIA s69(4)).
 *
 * Only labels opened up for public sign-up (labels.public_subscribe) are
 * ever named: the rest are internal segments (staff, donors, lapsed …) and
 * their names must not reach recipients. With none to name — including
 * hand-picked audiences, where no list membership or consent is implied —
 * the wording stays neutral.
 */
export function receivingReason(orgName: string, publicLabelNames: string[]): string {
  const names = publicLabelNames.map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) {
    return `You're receiving this because you're a contact of ${orgName}.`;
  }
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `You're receiving this because you're on ${orgName}'s ${list} ${
    names.length === 1 ? "list" : "lists"
  }.`;
}

/**
 * The per-recipient compliance footer (POPIA s69(4), stream 0B finding F10):
 * why they're receiving it, and the word "Unsubscribe" as a link. The
 * organisation's name and postal address are NOT repeated here: the brand
 * footer renderCampaignHtml already prints (name, address from the brand kit)
 * directly above this block, and renderCampaignText's sign-off does the same
 * in plain text.
 */
export function footerHtml(args: { prefsUrl: string; reason: string }): string {
  const url = escapeHtml(args.prefsUrl);
  return `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">
<tr><td style="padding:18px 36px;font-size:12px;line-height:1.6;color:#94a3b8;text-align:center;">
${escapeHtml(args.reason)}<br/>
<a href="${url}" style="color:#94a3b8;text-decoration:underline;">Unsubscribe</a>
&middot; <a href="${url}" style="color:#94a3b8;text-decoration:underline;">Manage email preferences</a>
</td></tr></table>`;
}

/** Plain-text twin of footerHtml. */
export function footerText(args: { prefsUrl: string; reason: string }): string {
  return `———\n${args.reason}\nUnsubscribe or manage email preferences: ${args.prefsUrl}`;
}

/**
 * HTML for one recipient, shared by the live send and the test send.
 * First-name tokens are filled in, then Hub links get newsletter UTM tags.
 */
export function campaignMessageHtml(args: {
  body: CampaignBody;
  campaignId: string;
  campaignName?: string | null;
  previewText?: string;
  brand?: RenderOpts["brand"];
  footerHtml?: string;
  testNotice?: string;
  firstName: string;
}): string {
  const html = substituteFirstName(
    renderCampaignHtml(args.body, {
      previewText: args.previewText,
      brand: args.brand,
      footerHtml: args.footerHtml,
      testNotice: args.testNotice,
    }),
    escapeHtml(args.firstName)
  );
  return tagNewsletterLinks(html, { id: args.campaignId, name: args.campaignName });
}

/**
 * Plain-text twin of campaignMessageHtml. Same Hub hosts and the same
 * skip rules (external, mailto, tel, unsubscribe, one-off tokens).
 */
export function campaignMessageText(args: {
  body: CampaignBody;
  campaignId: string;
  campaignName?: string | null;
  brand?: RenderOpts["brand"];
  testNotice?: string;
  firstName: string;
  footerText?: string;
}): string {
  const bodyText = substituteFirstName(
    renderCampaignText(args.body, {
      brand: args.brand,
      testNotice: args.testNotice,
    }),
    args.firstName
  );
  const text = args.footerText ? `${bodyText}\n\n${args.footerText}` : bodyText;
  return tagNewsletterText(text, { id: args.campaignId, name: args.campaignName });
}

/**
 * Build the deliverability headers Gmail, Yahoo, and Microsoft reward.
 * - List-Unsubscribe + List-Unsubscribe-Post: RFC 8058 one-click unsubscribe.
 *   Required by Gmail / Yahoo for senders over ~5K emails/day as of 2024,
 *   and a strong inbox-placement signal at any volume.
 * - List-ID: groups campaigns under a logical list (per campaign here).
 * - Precedence is omitted. "bulk" pushes Gmail toward Promotions.
 * - X-Entity-Ref-ID: unique per-send identifier so threads don't collapse.
 */
export function deliverabilityHeaders(args: {
  oneClickUrl: string;
  campaignId: string;
  fromEmail: string;
  contactId: string;
  /** Included only when the caller already has a mailto unsubscribe address. */
  mailto?: string | null;
}): Record<string, string> {
  const domain = args.fromEmail.split("@")[1] ?? "ffsahub.com";
  const https = `<${args.oneClickUrl}>`;
  const mail = mailtoListItem(args.mailto);
  return {
    // Must be the POST endpoint: RFC 8058 clients POST here, and the
    // preferences page has no POST handler (finding F1).
    "List-Unsubscribe": mail ? `${https}, ${mail}` : https,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    "List-ID": `campaigns.${domain} <campaign-${args.campaignId}.${domain}>`,
    "X-Entity-Ref-ID": `${args.campaignId}:${args.contactId}`,
  };
}

function mailtoListItem(mailto: string | null | undefined): string | null {
  const raw = mailto?.trim();
  if (!raw) return null;
  const uri = /^mailto:/i.test(raw) ? raw : `mailto:${raw}`;
  if (!/^mailto:[^<>\s]+$/i.test(uri)) return null;
  return `<${uri}>`;
}

/**
 * Send one batch of a campaign. Idempotent + resumable: a contact who
 * already has a campaign_recipients row is skipped, so calling this
 * repeatedly drains the audience. Flips status sending → sent when done.
 *
 * Always called with a service-role admin client.
 */
export async function sendCampaignBatch(
  supabase: Client,
  campaignId: string,
  maxRecipients = MAX_PER_RUN
): Promise<BatchResult> {
  const base: BatchResult = {
    ok: true,
    sent: 0,
    failed: 0,
    remaining: 0,
    done: false,
  };

  // A preview or local run shares the production database but its sandbox
  // sends nothing (src/lib/email/send-mode.ts). Recording that as a send would
  // mark every recipient "sent", write 'sent' ledger rows and flip the
  // campaign to sent while nobody was emailed — so refuse before touching
  // anything.
  if (getEmailSendMode() !== "live") {
    return {
      ...base,
      ok: false,
      error:
        "Campaign sending is disabled outside production (email send mode is sandbox). Use Send test, or send from the live site.",
    };
  }

  const { data: campaign, error: cErr } = await supabase
    .from("campaigns")
    .select(
      "*, sending_identities(from_email, from_name, reply_to, sending_domains(domain, dkim_ok, dkim_selector, last_checked_at)), campaign_labels(label_id, labels(name, public_subscribe)), campaign_contacts(contact_id)"
    )
    .eq("id", campaignId)
    .maybeSingle();
  if (cErr || !campaign) return { ...base, ok: false, error: "Campaign not found" };

  // Doc 11 §8: do not send from a domain whose DKIM is missing — receivers
  // treat that mail as forged, so the send costs sender reputation and
  // delivers nothing. sendingBlockedReason fails OPEN on a domain that has
  // never been checked, so this can never stop mail because the daily job
  // has not run yet.
  const sendingDomain = campaign.sending_identities?.sending_domains;
  if (sendingDomain) {
    let blocked = sendingBlockedReason(sendingDomain);
    if (blocked) {
      // The stored flag is a snapshot from the last check, which may be hours
      // or days old and may predate the DNS record being added. Never refuse a
      // send on stale information: re-read DNS now, and if the domain is in
      // fact authenticated, save the corrected verdict and carry on.
      const live = await checkDomain(
        sendingDomain.domain,
        sendingDomain.dkim_selector ?? null
      );
      if (!live.error) {
        await supabase
          .from("sending_domains")
          .update({
            spf_ok: live.spfOk,
            dkim_ok: live.dkimOk,
            dmarc_ok: live.dmarcOk,
            dkim_selector: live.dkimSelector ?? sendingDomain.dkim_selector,
            expected_records: live.expected,
            last_checked_at: new Date().toISOString(),
            last_error: null,
            updated_at: new Date().toISOString(),
          })
          .eq("domain", sendingDomain.domain);
        blocked = live.dkimOk ? null : blocked;
      }
      if (blocked) return { ...base, ok: false, error: blocked };
    }
  }

  if (campaign.status === "sent") return { ...base, done: true };
  if (campaign.status === "cancelled" || campaign.status === "failed") {
    return { ...base, ok: false, error: `Campaign is ${campaign.status}` };
  }
  if (!campaign.subject?.trim()) {
    return { ...base, ok: false, error: "Campaign has no subject" };
  }
  if (!campaign.sending_identities) {
    return { ...base, ok: false, error: "Campaign is missing sender" };
  }
  const labelCount = (campaign.campaign_labels ?? []).length;
  const pickedCount = (campaign.campaign_contacts ?? []).length;
  if (labelCount === 0 && pickedCount === 0) {
    return { ...base, ok: false, error: "Campaign has no audience — add a label or individual contacts" };
  }

  // Plain letters must not go out signed "Your name" / "Your role". Blank is
  // allowed. The composer checks this too; the send route and the drip cron
  // both come through here, so a scheduled run cannot skip it.
  const signatureError = plainSignatureSendError(
    campaign.body_source && typeof campaign.body_source === "object"
      ? (campaign.body_source as { design?: { layout?: string; signature?: { name?: string; role?: string } } }).design
      : null
  );
  if (signatureError) return { ...base, ok: false, error: signatureError };

  if (campaign.status !== "sending") {
    await supabase.from("campaigns").update({ status: "sending" }).eq("id", campaignId);
  }

  // Audience for this campaign (DISTINCT across all its labels), minus
  // recipients already processed in earlier batches. Both queries are paged
  // past PostgREST's 1000-row cap — without this a 7000-contact audience was
  // silently truncated to the first 1000, so most contacts never got emailed.
  const [audience, doneRows] = await Promise.all([
    fetchAllRows<{ contact_id: string; email: string; first_name: string | null }>(
      (from, to) =>
        supabase
          .from("v_campaign_audience")
          .select("contact_id, email, first_name")
          .eq("campaign_id", campaignId)
          .order("contact_id", { ascending: true })
          .range(from, to)
    ),
    fetchAllRows<{ contact_id: string }>((from, to) =>
      supabase
        .from("campaign_recipients")
        .select("contact_id")
        .eq("campaign_id", campaignId)
        .order("contact_id", { ascending: true })
        .range(from, to)
    ),
  ]);

  const done = new Set(doneRows.map((r) => r.contact_id));
  const pending = audience.filter((a) => !done.has(a.contact_id));

  if (pending.length === 0) {
    await supabase
      .from("campaigns")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", campaignId);
    return { ...base, done: true };
  }

  const body = campaign.body_source as unknown as CampaignBody;
  const fromEmail = campaign.sending_identities.from_email;
  const fromName = campaign.sending_identities.from_name;
  const replyTo = campaign.sending_identities.reply_to;
  const brand = await getEffectiveBrand(supabase, campaign.sending_identity_id);
  const reason = receivingReason(
    brand.org_name,
    (
      (campaign.campaign_labels ?? []) as {
        labels?: { name?: string | null; public_subscribe?: boolean | null } | null;
      }[]
    )
      .filter((cl) => cl.labels?.public_subscribe === true)
      .map((cl) => cl.labels?.name ?? "")
  );

  type Recipient = { contact_id: string; email: string; first_name: string | null };
  const plan = await planCampaignSend<Recipient>(supabase, {
    campaignId,
    pending: pending as Recipient[],
    maxRecipients,
    dailySendCap: campaign.daily_send_cap,
  });
  if (plan.error) return { ...base, ok: false, error: plan.error };
  if (plan.held) {
    return { ...base, remaining: pending.length, done: false, dailyCapReached: true };
  }
  const toSend = plan.toSend;
  const startedAt = Date.now();

  let sent = 0;
  let failed = 0;
  let processed = 0;
  let rateLimited = false;

  for (let i = 0; i < toSend.length; i += RESEND_BATCH_SIZE) {
    // Leave room inside the function's 60s limit to record the last chunk.
    if (i > 0 && Date.now() - startedAt > RUN_TIME_BUDGET_MS) break;
    const chunk = toSend.slice(i, i + RESEND_BATCH_SIZE);

    const emails = chunk.map((recipient) => {
      const { prefsUrl, oneClickUrl } = unsubscribeLinksFor(recipient.contact_id, campaignId);
      const footer = { prefsUrl, reason };
      // Personalise [First Name] / {{first_name}} tokens the user dropped into
      // any block or the subject. Fall back to "there" when a contact has no
      // first name. The name is HTML-escaped before it lands in HTML so an odd
      // name can't break the markup (mirrors the workflow email path).
      const firstName = recipient.first_name?.trim() || "there";
      const html = campaignMessageHtml({
        body,
        campaignId,
        campaignName: campaign.name,
        previewText: campaign.preview_text ?? undefined,
        brand,
        footerHtml: footerHtml(footer),
        firstName,
      });
      const text = campaignMessageText({
        body,
        campaignId,
        campaignName: campaign.name,
        brand,
        firstName,
        footerText: footerText(footer),
      });
      return {
        fromEmail,
        fromName,
        replyTo,
        to: recipient.email,
        subject: substituteFirstName(campaign.subject, firstName),
        html,
        text,
        category: `campaign:${campaignId}`,
        headers: deliverabilityHeaders({
          oneClickUrl,
          campaignId,
          fromEmail,
          contactId: recipient.contact_id,
        }),
      };
    });

    // Same campaign + same recipients → same key. A run that died after
    // Resend accepted this chunk but before we recorded it rebuilds the
    // identical chunk on resume, and Resend returns the original ids rather
    // than emailing these people a second time.
    const idempotencyKey = createHash("sha256")
      .update(`campaign:${campaignId}:${chunk.map((r) => r.contact_id).join(",")}`)
      .digest("hex");

    const batch = await sendBatchViaResend(emails, idempotencyKey);

    // Plan quota / rate limit: stop and record NOTHING for this chunk, so a
    // later run retries them. Recording it would burn the contacts — the bug
    // that once turned a throttle into 600+ fake "bounces".
    if (batch.rateLimited) {
      rateLimited = true;
      break;
    }

    const nowIso = new Date().toISOString();
    const rows = chunk.map((recipient, j) => {
      const r = batch.results[j];
      return r.error
        ? {
            campaign_id: campaignId,
            contact_id: recipient.contact_id,
            bounce_reason: r.error.slice(0, 300),
          }
        : {
            campaign_id: campaignId,
            contact_id: recipient.contact_id,
            provider_message_id: r.messageId,
            sent_at: nowIso,
          };
    });

    // ignoreDuplicates: if a concurrent run (the composer loop and the cron
    // overlapping) already recorded a contact, keep its row; Resend's
    // idempotency key already stopped the duplicate email itself.
    const { data: inserted } = await supabase
      .from("campaign_recipients")
      .upsert(rows, { onConflict: "campaign_id,contact_id", ignoreDuplicates: true })
      .select("id, contact_id");
    const idByContact = new Map<string, string>(
      ((inserted ?? []) as { id: string; contact_id: string }[]).map((r) => [
        r.contact_id,
        r.id,
      ])
    );

    const ledgerRows: LedgerMirror[] = [];
    const activityRows: Record<string, unknown>[] = [];
    chunk.forEach((recipient, j) => {
      const r = batch.results[j];
      processed++;
      if (r.error) failed++;
      else sent++;
      const legacyId = idByContact.get(recipient.contact_id);
      if (!legacyId) return; // recorded by another run — it owns the ledger row
      ledgerRows.push({
        legacyId,
        toEmail: recipient.email,
        contactId: recipient.contact_id,
        campaignId,
        campaignName: campaign.name,
        subject: campaign.subject,
        identityId: campaign.sending_identity_id,
        status: r.error ? "failed" : "sent",
        providerMessageId: r.messageId,
        error: r.error?.slice(0, 300) ?? null,
        sentAt: r.error ? null : nowIso,
      });
      if (!r.error) {
        activityRows.push({
          contact_id: recipient.contact_id,
          event_type: "email_sent",
          related_campaign_id: campaignId,
          occurred_at: nowIso,
        });
      }
    });
    await mirrorToLedger(supabase, ledgerRows);
    if (activityRows.length > 0) {
      await supabase.from("activity_events").insert(activityRows);
    }
  }

  // Recipients still awaiting a send after this run. Uses `processed` (rather
  // than the slice length) so an early stop is reflected correctly.
  const remaining = pending.length - processed;
  const dailyCapReached =
    plan.dailyCap != null &&
    !rateLimited &&
    remaining > 0 &&
    plan.sentToday + sent >= plan.dailyCap;
  // Only flip to "sent" when the whole audience is drained AND we didn't stop
  // on a rate limit — otherwise a later run resumes the remainder.
  if (remaining === 0 && !rateLimited) {
    await supabase
      .from("campaigns")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", campaignId);
  }

  return {
    ok: true,
    sent,
    failed,
    rateLimited,
    dailyCapReached,
    remaining,
    done: remaining === 0 && !rateLimited,
  };
}
