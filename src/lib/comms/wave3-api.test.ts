import { describe, expect, it, vi } from "vitest";
import {
  CONSENT_EXCLUSIONS,
  CONSENT_EXCLUSION_META,
  fetchCampaignPreflight,
  fetchSegmentPreview,
  type PreflightResult,
  type SegmentPreviewResponse,
} from "./wave3-api";

describe("wave3-api PR #895 contract client", () => {
  it("lists all 6 PR #895 consent exclusion reasons with plain-English labels", () => {
    expect(CONSENT_EXCLUSION_META.map((m) => m.key)).toEqual([...CONSENT_EXCLUSIONS]);
    expect(CONSENT_EXCLUSIONS).toEqual([
      "no_email",
      "suppressed",
      "unsubscribed",
      "not_subscribed",
      "unsubscribed_label",
      "interest_topic_unconsented",
    ]);
  });

  it("POST /api/communications/segments/preview sends exact rule tree and parses verbatim response", async () => {
    const sampleResponse: SegmentPreviewResponse = {
      count: 42,
      matchedCount: 55,
      sampleContacts: [
        { id: "c1", firstName: "Lerato", lastName: "Mahlangu", email: "lerato@example.test" },
      ],
      excludedByConsentCount: 13,
      excludedByConsent: {
        no_email: 2,
        suppressed: 1,
        unsubscribed: 4,
        not_subscribed: 1,
        unsubscribed_label: 3,
        interest_topic_unconsented: 2,
      },
      interestGuardApplied: true,
      rulesNormalized: { op: "and", rules: [{ type: "has_label", label_id: "11111111-1111-1111-1111-111111111111" }] },
      usesPreviewOnlyLeaves: false,
    };

    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(sampleResponse), { status: 200 })
    );

    const res = await fetchSegmentPreview(
      {
        rule: { op: "and", rules: [{ type: "has_label", label_id: "11111111-1111-1111-1111-111111111111" }] },
        sampleSize: 10,
      },
      fetcher
    );

    expect(fetcher).toHaveBeenCalledWith(
      "/api/communications/segments/preview",
      expect.objectContaining({ method: "POST", cache: "no-store" })
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.count).toBe(42);
      expect(res.data.excludedByConsent.unsubscribed_label).toBe(3);
      expect(res.data.excludedByConsent.interest_topic_unconsented).toBe(2);
    }
  });

  it("maps 403 and 503 to calm plain-English guidance without leaking raw server strings", async () => {
    const forbiddenFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "RLS denied: contacts" }), { status: 403 })
    );
    const r403 = await fetchSegmentPreview({ rule: { op: "and", rules: [{ type: "in_country", countries: ["South Africa"] }] } }, forbiddenFetch);
    expect(r403.ok).toBe(false);
    if (!r403.ok) {
      expect(r403.kind).toBe("forbidden");
      expect(r403.message).toMatch(/Point leaders/i);
      expect(r403.message).not.toContain("RLS");
    }

    const unavailableFetch = vi.fn().mockResolvedValue(
      new Response("Service Unavailable", { status: 503 })
    );
    const r503 = await fetchCampaignPreflight("camp-1", unavailableFetch);
    expect(r503.ok).toBe(false);
    if (!r503.ok) {
      expect(r503.kind).toBe("unavailable");
      expect(r503.message).toMatch(/still rolling out/i);
    }
  });

  it("GET /api/campaigns/[id]/preflight returns exact PR #895 preflight shape with tracking OFF", async () => {
    const payload: PreflightResult = {
      campaignId: "camp-123",
      status: "pass",
      canSend: true,
      checks: [
        { id: "sender", label: "Sender and reply-to", status: "pass", message: "Sending as FFSA <news@ffsouthafrica.com>." },
        { id: "resend_tracking", label: "Open and click tracking off", status: "pass", message: "Open and click tracking are off." },
      ],
      audience: { included: 120, excludedByConsent: 18, candidates: 138 },
      tracking: { openTracking: false, clickTracking: false, confirmedOff: true, source: "env" },
      checkedAt: "2026-12-23T21:00:00Z",
    };

    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    const res = await fetchCampaignPreflight("camp-123", fetcher);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/campaigns/camp-123/preflight",
      expect.objectContaining({ method: "GET", cache: "no-store" })
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.tracking.openTracking).toBe(false);
      expect(res.data.tracking.clickTracking).toBe(false);
      expect(res.data.canSend).toBe(true);
    }
  });
});
