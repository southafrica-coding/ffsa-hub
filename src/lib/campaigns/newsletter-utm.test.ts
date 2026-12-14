import { afterEach, describe, expect, it, vi } from "vitest";
import { renderCampaignHtml } from "./blocks";
import { tagNewsletterLinks, tagNewsletterText } from "./newsletter-utm";

const campaign = { id: "cmp-123", name: "Spring Letter" };

function decodedHrefs(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    out.push(
      m[2]
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
    );
  }
  return out;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("tagNewsletterLinks", () => {
  it("tags www.ffsahub.com and ffsahub.com with newsletter utm params", () => {
    const html = [
      `<a href="https://www.ffsahub.com/events">Week</a>`,
      `<a style="color:#000;" href="https://ffsahub.com/store">Shop</a>`,
    ].join("");
    const tagged = tagNewsletterLinks(html, campaign);
    expect(decodedHrefs(tagged)).toEqual([
      "https://www.ffsahub.com/events?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter",
      "https://ffsahub.com/store?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter",
    ]);
  });

  it("keeps an existing query string and the #fragment", () => {
    const html = `<a href="https://www.ffsahub.com/store/p/book?ref=spring&amp;q=caf%C3%A9#buy">Book</a>`;
    const tagged = tagNewsletterLinks(html, campaign);
    expect(decodedHrefs(tagged)).toEqual([
      "https://www.ffsahub.com/store/p/book?ref=spring&q=caf%C3%A9&utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter#buy",
    ]);
  });

  it("does not overwrite utm params already on the link", () => {
    const kept = `<a href="https://ffsahub.com/e/send?utm_source=poster&amp;utm_medium=print&amp;utm_campaign=launch&amp;when=friday#tickets">Send</a>`;
    expect(tagNewsletterLinks(kept, campaign)).toBe(kept);

    const partial = `<a href="https://www.ffsahub.com/e/send?ref=1&amp;utm_source=poster#tickets">Send</a>`;
    expect(decodedHrefs(tagNewsletterLinks(partial, campaign))).toEqual([
      "https://www.ffsahub.com/e/send?ref=1&utm_source=poster&utm_medium=email&utm_campaign=spring-letter#tickets",
    ]);
  });

  it("leaves external links, mailto and tel alone", () => {
    const html = [
      `<a href="https://instagram.com/ffsa">Instagram</a>`,
      `<a href="https://ffsahub.com.evil.com/store">Spoof</a>`,
      `<a href="https://mail.ffsahub.com/store">Subdomain</a>`,
      `<a href="mailto:hello@ffsahub.com">Email</a>`,
      `<a href="tel:+27115550000">Call</a>`,
    ].join("");
    expect(tagNewsletterLinks(html, campaign)).toBe(html);
  });

  it("leaves unsubscribe and manage-preferences links alone", () => {
    const html = [
      `<a href="https://www.ffsahub.com/preferences?t=abc">Unsubscribe</a>`,
      `<a href="https://www.ffsahub.com/preferences?t=abc">Manage email preferences</a>`,
      `<a href="https://ffsahub.com/api/unsubscribe/one-click?token=test">One click</a>`,
    ].join("");
    expect(tagNewsletterLinks(html, campaign)).toBe(html);
  });

  it("leaves one-off token links alone", () => {
    const html = [
      `<a href="https://www.ffsahub.com/store/thanks?order=1&amp;t=signed">Thanks</a>`,
      `<a href="https://ffsahub.com/store/pdf?p=abc&amp;v=a%40b.com&amp;e=123&amp;s=sig">Download</a>`,
    ].join("");
    expect(tagNewsletterLinks(html, campaign)).toBe(html);
  });

  it("uses the campaign id when the name has no slug", () => {
    const html = `<a href="https://www.ffsahub.com/events">Week</a>`;
    expect(decodedHrefs(tagNewsletterLinks(html, { id: "cmp-9", name: "!!!" }))).toEqual([
      "https://www.ffsahub.com/events?utm_source=newsletter&utm_medium=email&utm_campaign=cmp-9",
    ]);
    expect(decodedHrefs(tagNewsletterLinks(html, { id: "cmp-9", name: "   " }))).toEqual([
      "https://www.ffsahub.com/events?utm_source=newsletter&utm_medium=email&utm_campaign=cmp-9",
    ]);
  });

  it("tags the NEXT_PUBLIC_APP_URL host and ignores other hosts", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://preview.example.test/app/");
    const html = [
      `<a href="https://preview.example.test/events">Preview</a>`,
      `<a href="https://other.example.test/events">Other</a>`,
    ].join("");
    expect(decodedHrefs(tagNewsletterLinks(html, campaign))).toEqual([
      "https://preview.example.test/events?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter",
      "https://other.example.test/events",
    ]);
  });

  it("does not tag stylesheets or run a second time", () => {
    const once = tagNewsletterLinks(
      `<link href="https://www.ffsahub.com/fonts.css" rel="stylesheet"><a href="https://www.ffsahub.com/events">Week</a>`,
      campaign
    );
    expect(once).toContain(`href="https://www.ffsahub.com/fonts.css"`);
    expect(tagNewsletterLinks(once, campaign)).toBe(once);
  });

  it("keeps params that follow a numeric ampersand entity, including the real fragment", () => {
    const html = [
      `<a href="https://www.ffsahub.com/store?a=1&#38;b=2#buy">Decimal</a>`,
      `<a href="https://ffsahub.com/store?a=1&#x26;b=2#buy">Hex</a>`,
    ].join("");
    expect(decodedHrefs(tagNewsletterLinks(html, campaign))).toEqual([
      "https://www.ffsahub.com/store?a=1&b=2&utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter#buy",
      "https://ffsahub.com/store?a=1&b=2&utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter#buy",
    ]);
  });

  it("tags ffsa-hub.vercel.app and leaves other vercel hosts", () => {
    const html = [
      `<a href="https://ffsa-hub.vercel.app/store">Hub</a>`,
      `<a href="https://other.vercel.app/store">Other</a>`,
    ].join("");
    expect(decodedHrefs(tagNewsletterLinks(html, campaign))).toEqual([
      "https://ffsa-hub.vercel.app/store?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter",
      "https://other.vercel.app/store",
    ]);
  });

  it("only rewrites a real href on an anchor, not data-href, a quoted href, or a comment", () => {
    const html = [
      `<a data-href="https://www.ffsahub.com/events" href="https://ffsahub.com/store">Shop</a>`,
      `<a title="href=&quot;https://www.ffsahub.com/events&quot;" href="https://example.com">External</a>`,
      `<!-- <a href="https://www.ffsahub.com/events">hidden</a> -->`,
      `<a href="https://www.ffsahub.com/schools">Schools</a>`,
    ].join("");
    const tagged = tagNewsletterLinks(html, campaign);
    expect(tagged).toContain(`data-href="https://www.ffsahub.com/events"`);
    expect(tagged).toContain(`title="href=&quot;https://www.ffsahub.com/events&quot;" href="https://example.com"`);
    expect(tagged).toContain(`<!-- <a href="https://www.ffsahub.com/events">hidden</a> -->`);
    expect(decodedHrefs(tagged)).toEqual([
      "https://ffsahub.com/store?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter",
      "https://example.com",
      "https://www.ffsahub.com/events",
      "https://www.ffsahub.com/schools?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter",
    ]);
  });

  it("tags Hub urls in plain text and skips the same links as html", () => {
    const text = [
      "Shop https://www.ffsahub.com/store?ref=spring#buy.",
      "Bare https://ffsahub.com/events",
      "Preview https://ffsa-hub.vercel.app/login",
      "External https://instagram.com/ffsa",
      "Mail mailto:hello@ffsahub.com",
      "Call tel:+27115550000",
      "Prefs https://www.ffsahub.com/preferences?t=abc",
      "Token https://www.ffsahub.com/store/thanks?order=1&t=signed",
    ].join("\n");
    const tagged = tagNewsletterText(text, campaign);
    expect(tagged).toContain(
      "https://www.ffsahub.com/store?ref=spring&utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter#buy."
    );
    expect(tagged).toContain(
      "https://ffsahub.com/events?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter"
    );
    expect(tagged).toContain(
      "https://ffsa-hub.vercel.app/login?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter"
    );
    expect(tagged).toContain("https://instagram.com/ffsa");
    expect(tagged).not.toContain("instagram.com/ffsa?");
    expect(tagged).toContain("mailto:hello@ffsahub.com");
    expect(tagged).toContain("tel:+27115550000");
    expect(tagged).toContain("https://www.ffsahub.com/preferences?t=abc");
    expect(tagged).not.toContain("preferences?t=abc&utm");
    expect(tagged).toContain("https://www.ffsahub.com/store/thanks?order=1&t=signed");
    expect(tagNewsletterText(tagged, campaign)).toBe(tagged);
  });

  it("tags a rendered campaign button and leaves the preferences footer", () => {
    const html = renderCampaignHtml(
      {
        version: 1 as const,
        blocks: [
          {
            id: "b1",
            type: "button",
            text: "Visit the store",
            url: "https://www.ffsahub.com/store?ref=spring#top",
          },
          {
            id: "b2",
            type: "text",
            text: `<p>Read more on <a href="https://ffsahub.com/schools">schools</a> or <a href="mailto:hello@ffsahub.com">email us</a>.</p>`,
          },
        ],
      },
      {
        footerHtml: `<a href="https://www.ffsahub.com/preferences?t=abc">Unsubscribe</a>`,
      }
    );
    const tagged = tagNewsletterLinks(html, campaign);
    const hrefs = decodedHrefs(tagged);
    expect(hrefs).toContain(
      "https://www.ffsahub.com/store?ref=spring&utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter#top"
    );
    expect(hrefs).toContain(
      "https://ffsahub.com/schools?utm_source=newsletter&utm_medium=email&utm_campaign=spring-letter"
    );
    expect(hrefs).toContain("mailto:hello@ffsahub.com");
    expect(hrefs).toContain("https://www.ffsahub.com/preferences?t=abc");
  });
});
