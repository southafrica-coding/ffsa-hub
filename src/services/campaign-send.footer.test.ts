import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  campaignMessageHtml,
  campaignMessageText,
  deliverabilityHeaders,
  footerHtml,
  footerText,
  receivingReason,
  sendCampaignBatch,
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
    expect(h["List-Unsubscribe"]).toMatch(/^<https:\/\/[^>]+\/api\/email\/unsubscribe\?t=[^>]+>$/);
    expect(h["List-Unsubscribe"]).not.toContain("/preferences");
    expect(h["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(h).not.toHaveProperty("Precedence");
    const token = decodeURIComponent(new URL(oneClickUrl).searchParams.get("t")!);
    expect(verifyPrefsToken(token)).toMatchObject({ valid: true, contactId: "c-1", campaignId: "cmp-1" });
    expect(prefsUrl).toContain("/preferences?t=");
  });

  it("keeps a mailto on List-Unsubscribe when the caller already has one", () => {
    const { oneClickUrl } = unsubscribeLinksFor("c-1", "cmp-1");
    const h = deliverabilityHeaders({
      oneClickUrl,
      campaignId: "cmp-1",
      fromEmail: "news@ffsahub.com",
      contactId: "c-1",
      mailto: "mailto:unsubscribe@ffsahub.com",
    });
    expect(h["List-Unsubscribe"]).toBe(
      `<${oneClickUrl}>, <mailto:unsubscribe@ffsahub.com>`
    );
    expect(h).not.toHaveProperty("Precedence");
  });

  it("names only the public lists; neutral wording otherwise", () => {
    expect(receivingReason("FFSA", ["FFSA Family"])).toBe("You're receiving this because you're on FFSA's FFSA Family list.");
    expect(receivingReason("FFSA", ["A", "B", "C"])).toContain("A, B and C lists");
    expect(receivingReason("FFSA", [])).toBe("You're receiving this because you're a contact of FFSA.");
    expect(receivingReason("FFSA", [])).not.toContain("agreed");
  });

  it("rendered email: Unsubscribe + why, and the org name/address appear ONCE (brand footer only)", () => {
    const brand = mergeBrand(null);
    const args = { prefsUrl: "https://www.ffsahub.com/preferences?t=abc", reason: receivingReason(brand.org_name, ["FFSA Family"]) };
    const html = renderCampaignHtml({ blocks: [] } as never, { brand, footerHtml: footerHtml(args) });
    expect(html).toContain(">Unsubscribe</a>");
    expect(html).toContain("receiving this because");
    expect(html.split("94 Steve Biko St, Potchefstroom, 2520, South Africa")).toHaveLength(2);
    const text = footerText(args);
    expect(text).toContain("Unsubscribe");
    expect(text).toContain("receiving this because");
    expect(text).not.toContain("Steve Biko");
  });
});

describe("campaign HTML for a real send and a test send", () => {
  it("tags Hub links after filling in the first name, and leaves the preferences footer", () => {
    const html = campaignMessageHtml({
      body: {
        version: 1 as const,
        blocks: [
          {
            id: "b1",
            type: "button",
            text: "Shop",
            url: "https://www.ffsahub.com/hi/[First Name]",
          },
        ],
      },
      campaignId: "cmp-123",
      campaignName: "Spring Letter",
      firstName: "Ada",
      testNotice: "Preview send to ada@example.com.",
      footerHtml: footerHtml({
        prefsUrl: "https://www.ffsahub.com/preferences?t=abc",
        reason: "You're receiving this because you're a contact of FFSA.",
      }),
    });
    expect(html).toContain("Preview send to ada@example.com.");
    expect(html).toContain(
      "https://www.ffsahub.com/hi/Ada?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring-letter"
    );
    expect(html).toContain("https://www.ffsahub.com/preferences?t=abc");
    expect(html.match(/utm_campaign=spring-letter/g)).toHaveLength(1);
  });

  it("tags Hub links in the plain-text part and leaves the preferences link", () => {
    const text = campaignMessageText({
      body: {
        version: 1 as const,
        blocks: [
          {
            id: "b1",
            type: "button",
            text: "Shop",
            url: "https://www.ffsahub.com/store?ref=spring#top",
          },
          {
            id: "b2",
            type: "text",
            text: `<p><a href="https://instagram.com/ffsa">Instagram</a></p>`,
          },
        ],
      },
      campaignId: "cmp-123",
      campaignName: "Spring Letter",
      firstName: "Ada",
      footerText: footerText({
        prefsUrl: "https://www.ffsahub.com/preferences?t=abc",
        reason: "You're receiving this because you're a contact of FFSA.",
      }),
    });
    expect(text).toContain(
      "https://www.ffsahub.com/store?ref=spring&utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter#top"
    );
    expect(text).toContain("https://instagram.com/ffsa");
    expect(text).not.toContain("instagram.com/ffsa?");
    expect(text).toContain("https://www.ffsahub.com/preferences?t=abc");
    expect(text).not.toContain("preferences?t=abc&");
  });
});

describe("campaign sends are refused outside production (S1)", () => {
  it("a preview records nothing: no query is made and the campaign is not touched", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const from = vi.fn(() => {
      throw new Error("no DB access expected");
    });
    const r = await sendCampaignBatch({ from }, "cmp-1");
    expect(r).toMatchObject({ ok: false, sent: 0, done: false });
    expect(r.error).toMatch(/outside production/i);
    expect(from).not.toHaveBeenCalled();
  });
  it("EMAIL_SEND_MODE=sandbox in production is refused too", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("EMAIL_SEND_MODE", "sandbox");
    const from = vi.fn();
    expect((await sendCampaignBatch({ from }, "cmp-1")).ok).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });
});

describe("plain letter placeholder signature is refused by the sender", () => {
  function liveCampaign(signature: { name: string; role: string }) {
    const calls: string[] = [];
    return {
      calls,
      from(table: string) {
        calls.push(table);
        const builder: Record<string, (...args: unknown[]) => unknown> = {};
        const chain = () => builder;
        builder.select = chain;
        builder.eq = chain;
        builder.update = chain;
        builder.maybeSingle = () =>
          Promise.resolve({
            data: {
              status: "scheduled",
              subject: "Hello",
              name: "Note",
              body_source: {
                version: 1,
                blocks: [{ id: "t", type: "text", text: "Hi" }],
                design: { layout: "plain", signature },
              },
              sending_identities: {
                from_email: "news@ffsahub.com",
                from_name: "FFSA",
                reply_to: null,
                sending_domains: null,
              },
              campaign_labels: [{ label_id: "lab" }],
              campaign_contacts: [],
            },
            error: null,
          });
        return builder;
      },
    };
  }

  it("a scheduled or drip run does not send when the signature is still the placeholder", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const supabase = liveCampaign({ name: "YOUR NAME", role: "Editor" });
    const r = await sendCampaignBatch(supabase, "cmp-1");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Your name/);
    expect(r.sent).toBe(0);
    expect(supabase.calls).toEqual(["campaigns"]);
  });

  it("your role is refused the same way", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const refused = await sendCampaignBatch(liveCampaign({ name: "Ada", role: "Your Role" }), "cmp-1");
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/Your role/);
  });
});
