import { describe, expect, it } from "vitest";
import { defaultOgCard } from "@/lib/og/default-card";
import { STORE_PRODUCT_OG_CONTENT_TYPE } from "@/lib/og/store-card";
import { toOgJpeg } from "@/lib/og/og-jpeg";
import {
  PRODUCT_UNAVAILABLE_DESCRIPTION,
  PRODUCT_UNAVAILABLE_TITLE,
  storeProductShareCard,
  storeProductShareMetadata,
} from "./product-share";

const SECRET = "Secret Zine 2027";
const published = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "yearendreview2026",
  title: "Year-End Review 2026",
  subtitle: "Read in your browser, or collect at the base.",
  status: "published" as const,
  kind: "digital" as const,
  price_cents: 0,
  currency: "ZAR" as const,
  description: null,
  cover_image_url: null,
  offer_pdf: false,
  subscription_months: null,
  ships: false,
  allow_delivery: false,
  allow_collect: false,
  delivery_fee_cents: 0,
  is_preorder: false,
  preorder_ships_on: null,
  allow_gift: false,
  allow_code_packs: false,
  sort_order: 0,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

function leaks(meta: unknown, secrets: string[] = [SECRET]) {
  return secrets.filter((s) => JSON.stringify(meta).includes(s));
}

describe("storeProductShareMetadata", () => {
  it("uses generic copy and no product name for unpublished or archived products", () => {
    for (const product of [
      null,
      { ...published, title: SECRET, status: "draft" as const },
      { ...published, title: SECRET, status: "archived" as const },
    ]) {
      const meta = storeProductShareMetadata(product);
      expect(meta.title).toBe(PRODUCT_UNAVAILABLE_TITLE);
      expect(meta.description).toBe(PRODUCT_UNAVAILABLE_DESCRIPTION);
      expect(meta.openGraph).not.toHaveProperty("images");
      expect(leaks(meta)).toEqual([]);
    }
  });

  it("keeps the title and subtitle for a published product", () => {
    const meta = storeProductShareMetadata(published);
    expect(meta.title).toBe("Year-End Review 2026");
    expect(meta.description).toBe(published.subtitle);
  });
});

describe("storeProductShareCard", () => {
  it("returns the generic branded default card for an unpublished product", async () => {
    const [hidden, generic] = await Promise.all([
      storeProductShareCard({ ...published, title: SECRET, status: "draft" }),
      defaultOgCard(),
    ]);
    const { body } = await toOgJpeg(await generic.arrayBuffer());
    expect(hidden.headers.get("content-type")).toBe(STORE_PRODUCT_OG_CONTENT_TYPE);
    expect(Buffer.from(await hidden.arrayBuffer())).toEqual(body);
  }, 30_000);

  it("renders a typographic product card for a published product without a cover", async () => {
    const [listed, generic] = await Promise.all([
      storeProductShareCard(published),
      defaultOgCard(),
    ]);
    expect(listed.headers.get("content-type")).toBe(STORE_PRODUCT_OG_CONTENT_TYPE);
    expect(Buffer.from(await listed.arrayBuffer())).not.toEqual(
      Buffer.from(await generic.arrayBuffer())
    );
  }, 30_000);

  it("serves the declared contentType on cover, typographic, and hidden paths", async () => {
    const hidden = await storeProductShareCard({
      ...published,
      title: SECRET,
      status: "draft",
    });
    const typographic = await storeProductShareCard(published);
    expect(hidden.headers.get("content-type")).toBe(STORE_PRODUCT_OG_CONTENT_TYPE);
    expect(typographic.headers.get("content-type")).toBe(STORE_PRODUCT_OG_CONTENT_TYPE);
  }, 30_000);
});
