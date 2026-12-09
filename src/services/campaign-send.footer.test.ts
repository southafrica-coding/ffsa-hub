import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  deliverabilityHeaders,
  footerHtml,
  footerText,
  receivingReason,
  unsubscribeLinksFor,
} from "./campaign-send";
import { verifyPrefsToken } from "@/lib/tokens/unsubscribe";
import { renderCampaignHtml } from "@/lib/campaigns/blocks";
import { mergeBrand } from "./brand";

beforeEach(() => vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "test-secret-not-real"));
afterEach(() => vi.unstubAllEnvs());

describe("campaign unsubscribe + POPIA s69(4) footer", () => {
  it("List-Unsubscribe names the RFC 8058 POST endpoint, with the same signed token", () => {
    const { prefsUrl, oneClickUrl } = unsubscribeLinksFor("c-1", "cmp-1");
    const h = deliverabilityHeaders({ oneClickUrl, campaignId: "cmp-1", fromEmail: "news@ffsahub.com", contactId: "c-1" });
    expect(h["List-Unsubscribe"]).toMatch(/^<https:\/\/[^>]+\/api\/unsubscribe\/one-click\?token=[^>]+>$/);
    expect(h["List-Unsubscribe"]).not.toContain("/preferences");
    expect(h["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const token = decodeURIComponent(new URL(oneClickUrl).searchParams.get("token")!);
    expect(verifyPrefsToken(token)).toMatchObject({ valid: true, contactId: "c-1", campaignId: "cmp-1" });
    expect(prefsUrl).toContain("/preferences?t=");
  });

  it("the reason names the campaign's lists", () => {
    expect(receivingReason("FFSA", ["FFSA Family"])).toBe("You're receiving this because you're on FFSA's FFSA Family list.");
    expect(receivingReason("FFSA", ["A", "B", "C"])).toContain("A, B and C lists");
    expect(receivingReason("FFSA", [])).toContain("agreed to hear from us");
  });

  it("rendered email has Unsubscribe, org name, postal address and why", () => {
    const brand = mergeBrand(null);
    const args = {
      prefsUrl: "https://www.ffsahub.com/preferences?t=abc",
      orgName: brand.org_name,
      orgAddress: brand.org_address,
      reason: receivingReason(brand.org_name, ["FFSA Family"]),
    };
    const html = renderCampaignHtml({ blocks: [] } as never, { brand, footerHtml: footerHtml(args) });
    expect(html).toContain(">Unsubscribe</a>");
    expect(html).toContain("Fire &amp; Fragrance South Africa");
    expect(html).toContain("94 Steve Biko St, Potchefstroom, 2520, South Africa");
    expect(html).toContain("receiving this because");
    const text = footerText(args);
    expect(text).toContain("Unsubscribe");
    expect(text).toContain("Fire & Fragrance South Africa · 94 Steve Biko St");
    expect(text).toContain("receiving this because");
  });
});
