import { describe, it, expect } from "vitest";
import { renderCampaignHtml, type CampaignBody } from "./blocks";
import { mergeBrand, absoluteBrandUrl } from "@/services/brand";

const body: CampaignBody = {
  version: 1,
  blocks: [
    {
      id: "img1",
      type: "image",
      url: "https://example.com/stats.jpg",
      alt: "",
      fullBleed: true,
    },
  ],
};

describe("campaign email: logo and full-bleed edges", () => {
  it("makes the default brand logo an absolute https URL (not '#')", () => {
    const brand = mergeBrand(null);
    expect(brand.logo_url).toMatch(/^https:\/\/.+\/brand\/ff-wordmark-black@email\.png$/);
    const html = renderCampaignHtml(body, { brand });
    expect(html).toContain(`src="${brand.logo_url}"`);
    expect(html).not.toContain('src="#"');
  });

  it("leaves absolute and protocol-relative logo URLs alone, and empty as null", () => {
    expect(absoluteBrandUrl("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(absoluteBrandUrl("//cdn.example.com/a.png")).toBe("//cdn.example.com/a.png");
    expect(absoluteBrandUrl("  ")).toBeNull();
    expect(absoluteBrandUrl(null)).toBeNull();
  });

  it("does not hard-code a -56px bleed that overflows on phones", () => {
    const html = renderCampaignHtml(body, { brand: mergeBrand(null) });
    expect(html).not.toContain("margin:0 -56px");
    expect(html).toContain('class="ff-bleed" style="margin:0;"');
    // Only wide screens get the bleed.
    expect(html).toMatch(/@media only screen and \(min-width:601px\)\{\s*\.ff-bleed\{margin-left:-56px!important;margin-right:-56px!important;\}/);
  });
});
