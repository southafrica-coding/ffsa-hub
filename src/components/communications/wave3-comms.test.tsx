// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SegmentBuilder } from "./segment-builder";
import { CampaignPreflightPanel } from "./campaign-preflight-panel";
import { CampaignAnalytics } from "@/app/(admin)/communications/campaigns/[id]/campaign-analytics";
import type { PreflightResult, SegmentPreviewResponse } from "@/lib/comms/wave3-api";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mountAsync(el: ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(el);
    await Promise.resolve();
    await Promise.resolve();
  });
  return host;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
});

describe("Comms CRM Wave 3 UI", () => {
  it("SegmentBuilder renders matched vs excluded counts and all non-zero PR #895 consent exclusions", async () => {
    const preview: SegmentPreviewResponse = {
      count: 184,
      matchedCount: 210,
      sampleContacts: [
        { id: "c-1", firstName: "Mpho", lastName: "Ndlovu", email: "mpho@example.test" },
      ],
      excludedByConsentCount: 26,
      excludedByConsent: {
        no_email: 4,
        suppressed: 3,
        unsubscribed: 9,
        not_subscribed: 2,
        unsubscribed_label: 5,
        interest_topic_unconsented: 3,
      },
      interestGuardApplied: true,
      rulesNormalized: { op: "and", rules: [{ type: "has_label", label_id: "11111111-1111-1111-1111-111111111111" }] },
      usesPreviewOnlyLeaves: false,
    };

    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(preview), { status: 200 }));

    const el = await mountAsync(
      <SegmentBuilder
        labels={[{ id: "11111111-1111-1111-1111-111111111111", name: "Prayer Room Updates" }]}
        lists={[{ id: "22222222-2222-2222-2222-222222222222", name: "2026 Ministry Partners" }]}
        fetcher={fetcher}
      />
    );

    expect(el.querySelector('[data-testid="preview-included-count"]')?.textContent).toBe("184");
    expect(el.querySelector('[data-testid="preview-matched-count"]')?.textContent).toBe("210");
    expect(el.querySelector('[data-testid="preview-excluded-count"]')?.textContent).toBe("26");
    expect(el.querySelector('[data-testid="exclusion-unsubscribed_label"]')?.textContent).toBe("5");
    expect(el.querySelector('[data-testid="exclusion-interest_topic_unconsented"]')?.textContent).toBe("3");
    expect(el.querySelector('[data-testid="exclusion-suppressed"]')?.textContent).toBe("3");
    expect(el.textContent).toContain("Mpho Ndlovu");
  });

  it("SegmentBuilder renders calm permission notice on 403", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Not authorized" }), { status: 403 }));
    const el = await mountAsync(
      <SegmentBuilder
        labels={[{ id: "11111111-1111-1111-1111-111111111111", name: "Prayer Room Updates" }]}
        lists={[]}
        fetcher={fetcher}
      />
    );

    expect(el.querySelector('[data-testid="segment-preview-error"]')?.textContent).toMatch(/Point leaders/i);
  });

  it("CampaignPreflightPanel displays checks and confirms open & click tracking OFF with no toggle", async () => {
    const payload: PreflightResult = {
      campaignId: "camp-1",
      status: "warn",
      canSend: true,
      checks: [
        { id: "sender", label: "Sender and reply-to", status: "pass", message: "Sending as FFSA <news@ffsouthafrica.com>." },
        { id: "audience_consent", label: "Audience and consent", status: "pass", message: "120 eligible, 14 excluded by consent." },
        { id: "resend_tracking", label: "Open and click tracking off", status: "warn", message: "Hub never adds tracking; confirm domain setting is off in Resend." },
      ],
      audience: { included: 120, excludedByConsent: 14, candidates: 134 },
      tracking: { openTracking: false, clickTracking: false, confirmedOff: false, source: "hub" },
      checkedAt: "2026-12-23T21:00:00Z",
    };

    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
    const el = await mountAsync(<CampaignPreflightPanel campaignId="camp-1" fetcher={fetcher} />);

    expect(el.querySelector('[data-testid="preflight-tracking-off"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="preflight-check-resend_tracking"]')?.textContent).toContain("Open and click tracking off");
    expect(el.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it("CampaignAnalytics shows privacy-first delivery stats only and never Opened or Clicked", async () => {
    const el = await mountAsync(
      <CampaignAnalytics
        stats={{
          campaign_id: "camp-1",
          total_recipients: 100,
          sent: 100,
          delivered: 96,
          opened: 0,
          clicked: 0,
          bounced: 4,
          unsubscribed: 1,
        }}
      />
    );
    expect(el.textContent).toContain("Sent");
    expect(el.textContent).toContain("Delivered");
    expect(el.textContent).toContain("Bounced");
    expect(el.textContent).toContain("Unsubscribed");
    expect(el.textContent).toMatch(/open and click tracking stay off/i);
    expect(el.textContent).not.toMatch(/\bOpened\b/);
    expect(el.textContent).not.toMatch(/\bClicked\b/);
  });
});
