/**
 * Typed frontend client & plain-English mappers for PR #895 (hub-backend/hulc-comms-v2):
 *   - POST /api/communications/segments/preview
 *   - GET  /api/campaigns/[id]/preflight
 *
 * Kept separate from backend files (src/lib/comms/segment-preview.ts, preflight.ts)
 * so UI has zero file overlap with Backend PR #895.
 */

export const CONTACT_STATUSES = ["active", "inactive", "archived"] as const;
export type ContactStatusValue = (typeof CONTACT_STATUSES)[number];

export const MARKETING_STATUSES = ["subscribed", "unsubscribed_all", "bounced", "pending"] as const;
export type MarketingStatusValue = (typeof MARKETING_STATUSES)[number];

export type SegmentLeaf =
  | { type: "has_label"; label_id: string }
  | { type: "in_list"; list_id: string }
  | { type: "in_country"; countries: string[] }
  | { type: "status"; values: string[] }
  | { type: "consent_status"; values: string[] }
  | { type: "campus"; values: string[] };

export type SegmentRule =
  | SegmentLeaf
  | { op: "and" | "or"; rules: SegmentRule[] }
  | { op: "not"; rule: SegmentRule };

export type RulesNormalized = { op: "and" | "or"; rules: SegmentRule[] };

export const CONSENT_EXCLUSIONS = [
  "no_email",
  "suppressed",
  "unsubscribed",
  "not_subscribed",
  "unsubscribed_label",
  "interest_topic_unconsented",
] as const;

export type ConsentExclusion = (typeof CONSENT_EXCLUSIONS)[number];

export interface SegmentPreviewSampleContact {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
}

export interface SegmentPreviewResponse {
  count: number;
  matchedCount: number;
  sampleContacts: SegmentPreviewSampleContact[];
  excludedByConsentCount: number;
  excludedByConsent: Record<ConsentExclusion, number>;
  interestGuardApplied: boolean;
  rulesNormalized: RulesNormalized;
  usesPreviewOnlyLeaves: boolean;
}

/**
 * PR #895 request body, { rule } form: normalizeSegmentRules accepts { rule },
 * { rules, match } or the flat form, and rejects a top-level "op" with 400.
 */
export interface SegmentPreviewRequest {
  rule: { op: "and" | "or"; rules: SegmentRule[] };
  sampleSize?: number;
}

/** Builds the exact body POST /api/communications/segments/preview accepts. */
export function buildSegmentPreviewRequest(matchOp: "and" | "or", rules: SegmentRule[], sampleSize = 10): SegmentPreviewRequest {
  return { rule: { op: matchOp, rules }, sampleSize };
}

export type PreflightStatus = "pass" | "warn" | "fail";

export type PreflightCheckId =
  | "sender"
  | "audience_consent"
  | "unsubscribe"
  | "daily_send_cap"
  | "sending_domain"
  | "resend_tracking"
  | "campaign_status"
  | "subject";

export interface PreflightCheck {
  id: PreflightCheckId;
  label: string;
  status: PreflightStatus;
  message: string;
  details?: Record<string, unknown>;
}

export interface PreflightResult {
  campaignId: string;
  status: PreflightStatus;
  canSend: boolean;
  checks: PreflightCheck[];
  audience: { included: number; excludedByConsent: number; candidates: number };
  tracking: { openTracking: false; clickTracking: false; confirmedOff: boolean; source: string };
  checkedAt: string;
}

export interface ConsentExclusionMeta {
  key: ConsentExclusion;
  label: string;
  detail: string;
}

export const CONSENT_EXCLUSION_META: readonly ConsentExclusionMeta[] = [
  {
    key: "no_email",
    label: "No email address",
    detail: "Contact has no email address on file.",
  },
  {
    key: "suppressed",
    label: "Suppressed (bounced or complained)",
    detail: "Blocked from sending after a hard bounce or spam complaint.",
  },
  {
    key: "unsubscribed",
    label: "Globally unsubscribed",
    detail: "Asked to stop receiving all email updates.",
  },
  {
    key: "not_subscribed",
    label: "Not subscribed",
    detail: "Marketing status is pending, bounced, or unsubscribed.",
  },
  {
    key: "unsubscribed_label",
    label: "Unsubscribed from this label",
    detail: "Opted out of the specific topic label matched by this segment.",
  },
  {
    key: "interest_topic_unconsented",
    label: "Interest sign-up without email consent",
    detail: "Signed up on an interest page without ticking ongoing email updates.",
  },
];

export type CommsApiErrorKind = "unauthenticated" | "forbidden" | "validation" | "unavailable" | "failed";

export type CommsApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; kind: CommsApiErrorKind; message: string; fieldErrors?: Record<string, string> };

function friendlyStatusError(status: number, fallback: string, fieldErrors?: Record<string, string>): CommsApiResult<never> {
  if (status === 401) {
    return { ok: false, kind: "unauthenticated", message: "Please sign in again to continue." };
  }
  if (status === 403) {
    return {
      ok: false,
      kind: "forbidden",
      message: "Contacts and audience previews are limited to Point leaders and Comms or CRM admins.",
    };
  }
  if (status === 400) {
    return {
      ok: false,
      kind: "validation",
      message: "Check your segment rules and try again.",
      fieldErrors,
    };
  }
  if (status === 404 || status === 501 || status === 503) {
    return {
      ok: false,
      kind: "unavailable",
      message: "This preview service is still rolling out. Your data is safe — try again shortly.",
    };
  }
  return { ok: false, kind: "failed", message: fallback };
}

export async function fetchSegmentPreview(
  payload: SegmentPreviewRequest,
  fetcher: typeof fetch = fetch
): Promise<CommsApiResult<SegmentPreviewResponse>> {
  try {
    const res = await fetcher("/api/communications/segments/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let fieldErrors: Record<string, string> | undefined;
      try {
        const body = (await res.json()) as { fieldErrors?: Record<string, string> };
        if (body && typeof body.fieldErrors === "object") fieldErrors = body.fieldErrors;
      } catch {
        // Ignore non-JSON error bodies
      }
      return friendlyStatusError(res.status, "We couldn’t preview this audience right now. Please try again.", fieldErrors);
    }
    const data = (await res.json()) as SegmentPreviewResponse;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      kind: "failed",
      message: "Couldn’t reach the server. Check your connection and try again.",
    };
  }
}

export async function fetchCampaignPreflight(
  campaignId: string,
  fetcher: typeof fetch = fetch
): Promise<CommsApiResult<PreflightResult>> {
  try {
    const res = await fetcher(`/api/campaigns/${encodeURIComponent(campaignId)}/preflight`, {
      method: "GET",
      cache: "no-store",
    });
    if (!res.ok) {
      return friendlyStatusError(res.status, "We couldn’t load the deliverability check right now. Please try again.");
    }
    const data = (await res.json()) as PreflightResult;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      kind: "failed",
      message: "Couldn’t reach the server to run the pre-flight check.",
    };
  }
}
