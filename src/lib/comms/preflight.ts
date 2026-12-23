// Wave 4 (Comms): pre-flight deliverability checklist for
// GET /api/campaigns/[id]/preflight. Read-only: nothing is written, sent or
// re-checked against DNS here (the send path does its own live DNS re-check).
//
// Checks: sender identity & reply-to, audience & consent guard, unsubscribe
// link/header, daily send cap & warm-up headroom, sending domain SPF/DKIM/DMARC,
// and Resend open/click tracking confirmed OFF.
//
// RESEND TRACKING: the Hub never turns open or click tracking on. Tracking is a
// per-domain setting in the Resend dashboard, and no Hub table stores it, so
// this check reports the Hub-side guarantee (no tracking code is added by the
// Hub) and stays "warn" until someone confirms the domain setting is off
// (COMMS_RESEND_TRACKING_CONFIRMED_OFF=true). It never enables anything.

export type PreflightStatus = "pass" | "warn" | "fail";

export type PreflightCheck = {
  id: "sender" | "audience_consent" | "unsubscribe" | "daily_send_cap" | "sending_domain" | "resend_tracking" | "campaign_status" | "subject";
  label: string;
  status: PreflightStatus;
  message: string;
  details?: Record<string, unknown>;
};

export type PreflightResult = {
  campaignId: string;
  status: PreflightStatus;
  canSend: boolean;
  checks: PreflightCheck[];
  audience: { included: number; excludedByConsent: number; candidates: number };
  tracking: { openTracking: false; clickTracking: false; confirmedOff: boolean; source: string };
  checkedAt: string;
};

export type PreflightCampaign = {
  id: string;
  status: string;
  subject: string | null;
  preview_text?: string | null;
  sending_identity_id: string | null;
  daily_send_cap?: unknown;
  labelCount: number;
  pickedCount: number;
  identity: {
    from_email: string | null;
    from_name: string | null;
    reply_to: string | null;
    is_active: boolean | null;
    domain: {
      domain: string;
      spf_ok: boolean | null;
      dkim_ok: boolean | null;
      dmarc_ok: boolean | null;
      last_checked_at: string | null;
    } | null;
  } | null;
};

export type PreflightInput = {
  campaign: PreflightCampaign;
  /** Recipients v_campaign_audience would send to. */
  audienceIncluded: number;
  /** Everyone the labels / picks would reach before consent rules. */
  audienceCandidates: number;
  /** Recipients of this campaign already sent (any day). */
  alreadySent: number;
  /** Recipients sent today (Johannesburg day). */
  sentToday: number;
  /** False when campaigns.daily_send_cap does not exist yet (migration 521 not merged). */
  dailyCapColumnPresent: boolean;
  trackingConfirmedOff: boolean;
  unsubscribeSecretConfigured: boolean;
  now: Date;
};

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DAILY_SEND_CAP_MAX = 100_000;

export function worst(statuses: PreflightStatus[]): PreflightStatus {
  if (statuses.includes("fail")) return "fail";
  if (statuses.includes("warn")) return "warn";
  return "pass";
}

function senderCheck(c: PreflightCampaign): PreflightCheck {
  const base = { id: "sender" as const, label: "Sender and reply-to" };
  const id = c.identity;
  if (!c.sending_identity_id || !id) return { ...base, status: "fail", message: "Pick a sender for this campaign." };
  const details = { fromEmail: id.from_email, fromName: id.from_name, replyTo: id.reply_to };
  if (!id.from_email || !EMAIL.test(id.from_email.trim())) return { ...base, status: "fail", message: "The sender's from address is missing or not a valid email.", details };
  if (id.is_active === false) return { ...base, status: "fail", message: "This sender is switched off. Pick an active sender.", details };
  if (!id.from_name?.trim()) return { ...base, status: "warn", message: "The sender has no display name. Add one so people recognise who it is from.", details };
  if (id.reply_to && !EMAIL.test(id.reply_to.trim())) return { ...base, status: "fail", message: "The reply-to address is not a valid email.", details };
  if (!id.reply_to) return { ...base, status: "warn", message: "No reply-to address. Replies will go to the from address.", details };
  return { ...base, status: "pass", message: "Sending as " + id.from_name + " <" + id.from_email + ">, replies to " + id.reply_to + ".", details };
}

function audienceCheck(c: PreflightCampaign, input: PreflightInput): PreflightCheck {
  const base = { id: "audience_consent" as const, label: "Audience and consent" };
  const excluded = Math.max(0, input.audienceCandidates - input.audienceIncluded);
  const details = { included: input.audienceIncluded, candidates: input.audienceCandidates, excludedByConsent: excluded };
  if (c.labelCount === 0 && c.pickedCount === 0) return { ...base, status: "fail", message: "No audience yet. Add a label or individual contacts.", details };
  if (input.audienceIncluded === 0) return { ...base, status: "fail", message: "Nobody in this audience can be emailed: everyone is unsubscribed, suppressed or has no email.", details };
  if (excluded > 0) return { ...base, status: "warn", message: input.audienceIncluded + " people will get this. " + excluded + " were left out because they are unsubscribed, suppressed or have no email.", details };
  return { ...base, status: "pass", message: input.audienceIncluded + " subscribed people will get this.", details };
}

function unsubscribeCheck(input: PreflightInput): PreflightCheck {
  const base = { id: "unsubscribe" as const, label: "Unsubscribe link" };
  if (!input.unsubscribeSecretConfigured) {
    return { ...base, status: "fail", message: "Unsubscribe links aren't set up yet, so emails would go out without a working unsubscribe link. Ask an admin to finish the email setup before sending.", details: { footerLink: false, listUnsubscribeHeader: false } };
  }
  return {
    ...base,
    status: "pass",
    message: "Unsubscribe links are set up. Every email gets a preferences link and an unsubscribe option in the recipient's email app.",
    details: { footerLink: true, listUnsubscribeHeader: true, oneClickHeader: true },
  };
}

function capNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

function dailyCapCheck(c: PreflightCampaign, input: PreflightInput): PreflightCheck {
  const base = { id: "daily_send_cap" as const, label: "Daily send cap and pacing" };
  const remaining = Math.max(0, input.audienceIncluded - input.alreadySent);
  if (!input.dailyCapColumnPresent) {
    return { ...base, status: "pass", message: "No daily send cap is set up yet, so this sends at full speed.", details: { dailyCap: null, capConfigured: false, remaining, sentToday: input.sentToday } };
  }
  const raw = capNumber(c.daily_send_cap);
  if (raw != null && Number.isInteger(raw) && raw > DAILY_SEND_CAP_MAX) {
    return { ...base, status: "fail", message: "The daily send cap can't be more than 100,000.", details: { dailyCap: raw, remaining } };
  }
  const cap = raw != null && Number.isInteger(raw) && raw >= 1 ? raw : null;
  if (cap == null) {
    return { ...base, status: "pass", message: "No daily send cap, so this sends at full speed.", details: { dailyCap: null, capConfigured: true, remaining, sentToday: input.sentToday } };
  }
  const headroom = Math.max(0, cap - input.sentToday);
  const days = headroom >= remaining ? 1 : 1 + Math.ceil((remaining - headroom) / cap);
  const details = { dailyCap: cap, capConfigured: true, sentToday: input.sentToday, headroomToday: headroom, remaining, daysToFinish: remaining === 0 ? 0 : days };
  if (remaining > 0 && headroom === 0) return { ...base, status: "warn", message: "Today's cap of " + cap + " is used up. The rest goes out from tomorrow.", details };
  if (remaining > headroom) return { ...base, status: "warn", message: "With a daily cap of " + cap + ", " + remaining + " people will take about " + days + " days.", details };
  return { ...base, status: "pass", message: "Today's cap has room for all " + remaining + " remaining people.", details };
}

function domainCheck(c: PreflightCampaign): PreflightCheck {
  const base = { id: "sending_domain" as const, label: "Sending domain (SPF, DKIM, DMARC)" };
  const d = c.identity?.domain ?? null;
  if (!d) {
    const fromDomain = c.identity?.from_email?.split("@")[1] ?? null;
    return { ...base, status: "warn", message: "This sender isn't linked to a checked sending domain" + (fromDomain ? " (" + fromDomain + ")" : "") + ".", details: { domain: fromDomain } };
  }
  const details = { domain: d.domain, spf: d.spf_ok, dkim: d.dkim_ok, dmarc: d.dmarc_ok, lastCheckedAt: d.last_checked_at };
  if (!d.last_checked_at) return { ...base, status: "warn", message: d.domain + " hasn't been checked yet.", details };
  if (d.dkim_ok === false) return { ...base, status: "fail", message: d.domain + " has no valid DKIM record, so mail from it will be treated as forged.", details };
  const weak = [d.spf_ok === false ? "SPF" : null, d.dmarc_ok === false ? "DMARC" : null].filter(Boolean);
  if (weak.length) return { ...base, status: "warn", message: d.domain + " is missing " + weak.join(" and ") + ". DKIM is fine, but add the missing record.", details };
  if (d.dkim_ok == null) return { ...base, status: "warn", message: "DKIM status for " + d.domain + " is unknown.", details };
  return { ...base, status: "pass", message: d.domain + " has SPF, DKIM and DMARC in place.", details };
}

function trackingCheck(input: PreflightInput): PreflightCheck {
  const base = { id: "resend_tracking" as const, label: "Open and click tracking off" };
  const details = { openTracking: false, clickTracking: false, hubAddsTracking: false, confirmedOff: input.trackingConfirmedOff };
  if (input.trackingConfirmedOff) return { ...base, status: "pass", message: "Open and click tracking are off.", details };
  return { ...base, status: "warn", message: "The Hub never turns tracking on. Confirm open and click tracking are off for the domain in Resend.", details };
}

export function buildPreflight(input: PreflightInput): PreflightResult {
  const c = input.campaign;
  const checks: PreflightCheck[] = [
    senderCheck(c),
    audienceCheck(c, input),
    unsubscribeCheck(input),
    dailyCapCheck(c, input),
    domainCheck(c),
    trackingCheck(input),
  ];
  if (c.status === "sent" || c.status === "cancelled" || c.status === "failed") {
    checks.push({ id: "campaign_status", label: "Campaign status", status: "fail", message: "This campaign is " + c.status + "." });
  }
  if (!c.subject?.trim()) {
    checks.push({ id: "subject", label: "Subject", status: "fail", message: "Add a subject line." });
  }
  const status = worst(checks.map((x) => x.status));
  return {
    campaignId: c.id,
    status,
    canSend: status !== "fail",
    checks,
    audience: {
      included: input.audienceIncluded,
      excludedByConsent: Math.max(0, input.audienceCandidates - input.audienceIncluded),
      candidates: input.audienceCandidates,
    },
    tracking: {
      openTracking: false,
      clickTracking: false,
      confirmedOff: input.trackingConfirmedOff,
      source: "Hub adds no tracking pixel or click redirect; Resend domain tracking setting is not readable from the Hub.",
    },
    checkedAt: input.now.toISOString(),
  };
}

/** Midnight-to-midnight Africa/Johannesburg (UTC+2, no DST), same as the 521 pacing. */
export function sastDayRange(now: Date): { start: Date; end: Date } {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const start = new Date(day + "T00:00:00+02:00");
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export function trackingConfirmedOffFromEnv(env: Record<string, string | undefined> = process.env): boolean {
  return env.COMMS_RESEND_TRACKING_CONFIRMED_OFF === "true";
}

/** PostgREST / Postgres "column does not exist" for campaigns.daily_send_cap. */
export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  // S4: only the Postgres / PostgREST "column does not exist" codes, never a message match.
  return error.code === "42703" || error.code === "PGRST204";
}
