import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { OG_SIZE } from "./defaults";
import { OG_PHOTO_MAX_BYTES } from "./og-jpeg";
import { STORE_PRODUCT_OG_CONTENT_TYPE, storeIndexOgCard, storeProductOgCard, storeProductPosterTitle } from "./store-card";

describe("storeProductPosterTitle", () => {
  it("keeps the year with the last word so 'Review 2026' does not wrap alone", () => {
    expect(storeProductPosterTitle("Year-End Review 2026")).toBe(
      "Year-End Review\u00A02026"
    );
  });
});

describe("store and reader cards", () => {
  it("renders a 1200×630 typographic store index PNG under 300 KB", async () => {
    const res = await storeIndexOgCard();
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.byteLength).toBeLessThan(OG_PHOTO_MAX_BYTES);
    const info = await sharp(buf).metadata();
    expect(info.format).toBe("png");
    expect(info.width).toBe(OG_SIZE.width);
    expect(info.height).toBe(OG_SIZE.height);
  }, 30_000);

  it("renders a photo-led product JPEG under 300 KB when a cover is provided", async () => {
    const cover = await sharp({
      create: { width: 800, height: 1200, channels: 3, background: { r: 20, g: 24, b: 40 } },
    })
      .jpeg()
      .toBuffer();
    const res = await storeProductOgCard({
      title: "Year-End Review 2026",
      cover: { bytes: cover, kind: "jpeg" },
    });
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.byteLength).toBeLessThan(OG_PHOTO_MAX_BYTES);
    const info = await sharp(buf).metadata();
    expect(info.format).toBe("jpeg");
    expect(info.width).toBe(OG_SIZE.width);
    expect(info.height).toBe(OG_SIZE.height);
  }, 30_000);

  it("renders a typographic product JPEG when there is no cover", async () => {
    const res = await storeProductOgCard({ title: "Year-End Review 2026" });
    expect(res.headers.get("content-type")).toBe(STORE_PRODUCT_OG_CONTENT_TYPE);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.byteLength).toBeLessThan(OG_PHOTO_MAX_BYTES);
    const info = await sharp(buf).metadata();
    expect(info.format).toBe("jpeg");
    expect(info.width).toBe(OG_SIZE.width);
    expect(info.height).toBe(OG_SIZE.height);
  }, 30_000);

  it("declares a contentType that matches the served type on cover and typographic paths", async () => {
    expect(STORE_PRODUCT_OG_CONTENT_TYPE).toBe("image/jpeg");
    const cover = await sharp({
      create: { width: 800, height: 1200, channels: 3, background: { r: 20, g: 24, b: 40 } },
    })
      .jpeg()
      .toBuffer();
    const withCover = await storeProductOgCard({
      title: "Year-End Review 2026",
      cover: { bytes: cover, kind: "jpeg" },
    });
    const typographic = await storeProductOgCard({ title: "Year-End Review 2026" });
    for (const res of [withCover, typographic]) {
      expect(res.headers.get("content-type")).toBe(STORE_PRODUCT_OG_CONTENT_TYPE);
      const info = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
      expect(info.format).toBe("jpeg");
    }
  }, 30_000);

});

describe("store product opengraph-image route", () => {
  it("exports the same contentType the card helpers serve", () => {
    const src = readFileSync(
      path.resolve(__dirname, "../../app/(public)/store/p/[slug]/opengraph-image.tsx"),
      "utf8"
    );
    expect(src).toMatch(/export const contentType = STORE_PRODUCT_OG_CONTENT_TYPE/);
  });
});
