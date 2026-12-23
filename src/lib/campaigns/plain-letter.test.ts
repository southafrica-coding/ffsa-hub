import { describe, expect, it } from "vitest";
import { mergeBrand } from "@/services/brand";
import { renderCampaignHtml, renderCampaignText } from "@/lib/campaigns/blocks";
import { getCampaignTemplate } from "@/lib/campaigns/templates";
import { PLAIN_LETTER_FONT, plainSignatureSendError } from "@/lib/campaigns/plain-letter";
import { substituteFirstName } from "@/lib/email/placeholders";

const brand = mergeBrand(null);

function plainBody() {
  const tpl = getCampaignTemplate("plain");
  if (!tpl) throw new Error("plain template missing");
  return tpl.build(() => "id");
}

describe("plain letter template", () => {
  it("is a single column with a first-name greeting, a text link and a signature", () => {
    const body = plainBody();
    expect(body.design?.layout).toBe("plain");
    expect(body.design?.showHeader).toBe(false);
    expect(body.blocks.some((b) => b.type === "button" || b.type === "cta")).toBe(false);
    expect(body.blocks.some((b) => b.type === "button" || b.type === "cta" || b.type === "image")).toBe(false);
    const greeting = body.blocks.find((b) => b.type === "text");
    expect(greeting && greeting.type === "text" && greeting.text).toContain("[First Name]");
    expect(body.design?.signature?.name ?? "").toBe("");
    expect(body.design?.signature?.role ?? "").toBe("");
    expect(plainSignatureSendError(body.design)).toBeNull();
    expect(
      plainSignatureSendError({ layout: "plain", signature: { name: "Your name", role: "" } })
    ).toMatch(/Your name/);
    expect(
      plainSignatureSendError({ layout: "plain", signature: { name: "YOUR NAME", role: "Editor" } })
    ).toMatch(/Your name/);
    expect(
      plainSignatureSendError({ layout: "plain", signature: { name: "", role: "" } })
    ).toBeNull();
    expect(
      plainSignatureSendError({ layout: "plain", signature: { name: "Ada", role: "Communications" } })
    ).toBeNull();
  });

  it("renders at a phone width with system fonts, no banner, card, button or second image", () => {
    const body = plainBody();
    body.design = {
      ...body.design,
      signature: { name: "Amahle Dlamini", role: "Communications" },
    };
    body.blocks.push(
      {
        id: "photo",
        type: "image",
        url: "https://example.com/one.jpg",
        alt: "A photo",
      },
      {
        id: "extra",
        type: "image",
        url: "https://example.com/two.jpg",
        alt: "Second",
      },
      {
        id: "btn",
        type: "button",
        text: "Donate",
        url: "https://www.ffsahub.com/give",
        style: "filled",
      }
    );
    const html = substituteFirstName(renderCampaignHtml(body, { brand }), "Ada");
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|<link/i);
    expect(html).not.toMatch(/border-radius|height:4px|display:inline-block/i);
    expect(html).toContain("padding:28px 20px 36px");
    expect(html).toContain("max-width:560px");
    expect(html).toContain("width:100%");
    expect(html).toContain(PLAIN_LETTER_FONT.split(",")[0]);
    expect(html).toContain("Hi Ada,");
    expect(html).toContain("https://example.com/one.jpg");
    expect(html).not.toContain("two.jpg");
    expect(html).toContain("https://www.ffsahub.com/give");
    expect(html).toContain(">Donate</a>");
    expect(html).not.toMatch(/padding:13px 28px|text-transform:uppercase/);
    expect(html).toContain(body.design?.signature?.name ?? "");
    expect(html).toContain(body.design?.signature?.role ?? "");
    expect(html.match(/<img\b/gi)).toHaveLength(1);
    expect(html.match(/<td\b/gi)?.length).toBeLessThanOrEqual(2);

    const text = substituteFirstName(renderCampaignText(body, { brand }), "Ada");
    expect(text).toContain("Hi Ada,");
    expect(text).toContain("Donate (https://www.ffsahub.com/give)");
    expect(text).toContain(body.design?.signature?.name ?? "");
    expect(text).toContain(body.design?.signature?.role ?? "");
    expect(text).not.toContain("====");
    expect(text).not.toContain("two.jpg");
  });
});

describe("campaign HTML fonts", () => {
  it("editorial campaigns do not load Google Fonts and use a system stack", () => {
    const html = renderCampaignHtml(
      {
        version: 1,
        blocks: [{ id: "t", type: "text", text: "Hello" }],
        design: { text: { fontFamily: "roboto" } },
      },
      { brand }
    );
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).toContain("-apple-system");
    expect(html).not.toMatch(/font-family:[^;"]*Roboto/i);
  });
});
