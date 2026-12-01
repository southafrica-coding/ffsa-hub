import { describe, expect, it } from "vitest";
import { heroOgImages, lowercaseUrlScheme, readHeroImageUrl } from "./hero-image-url";

describe("readHeroImageUrl", () => {
  it("returns null when the column is missing, empty, or not a string", () => {
    expect(readHeroImageUrl(undefined)).toBeNull();
    expect(readHeroImageUrl(null)).toBeNull();
    expect(readHeroImageUrl({})).toBeNull();
    expect(readHeroImageUrl({ hero_image_url: null })).toBeNull();
    expect(readHeroImageUrl({ hero_image_url: "" })).toBeNull();
    expect(readHeroImageUrl({ hero_image_url: "  " })).toBeNull();
    expect(readHeroImageUrl({ hero_image_url: 1 })).toBeNull();
  });

  it("lowercases the scheme and accepts only http(s) absolute URLs", () => {
    expect(readHeroImageUrl({ hero_image_url: "HTTPS://CDN.Example.COM/Hero.JPG" })).toBe(
      "https://CDN.Example.COM/Hero.JPG"
    );
    expect(readHeroImageUrl({ hero_image_url: "HTTP://example.com/a.jpg" })).toBe(
      "http://example.com/a.jpg"
    );
    expect(readHeroImageUrl({ hero_image_url: "https://example.com/a.jpg" })).toBe(
      "https://example.com/a.jpg"
    );
    expect(readHeroImageUrl({ hero_image_url: "javascript:alert(1)" })).toBeNull();
    expect(readHeroImageUrl({ hero_image_url: "data:image/png;base64,abc" })).toBeNull();
    expect(readHeroImageUrl({ hero_image_url: "/relative.jpg" })).toBeNull();
  });

  it("builds 1200×630 metadata images from the (already lowercased) URL", () => {
    const url = lowercaseUrlScheme("HTTPS://example.com/h.jpg");
    expect(url).toBe("https://example.com/h.jpg");
    expect(heroOgImages(url, "Camp")).toEqual([
      { url, width: 1200, height: 630, alt: "Camp" },
    ]);
  });
});
