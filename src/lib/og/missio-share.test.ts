import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { absoluteDefaultOgImageUrl } from "@/lib/og/defaults";
import {
  CONNECT_DOCUMENT_TITLE,
  CONNECT_OG_TITLE,
  JOIN_DOCUMENT_TITLE,
  JOIN_OG_TITLE,
  connectShareMetadata,
  joinShareMetadata,
  missioPreviewShareMetadata,
  missioPrivateShareMetadata,
  missioShareMetadata,
} from "./missio-share";

function titlesOf(meta: ReturnType<typeof missioShareMetadata>) {
  const og = meta.openGraph as { title?: string; description?: string; images?: unknown };
  const tw = meta.twitter as { title?: string; description?: string; images?: unknown };
  return { og, tw };
}

function imageUrls(meta: ReturnType<typeof missioShareMetadata>): string[] {
  const { og, tw } = titlesOf(meta);
  const collected: string[] = [];
  for (const images of [og.images, tw.images]) {
    const list = Array.isArray(images) ? images : images ? [images] : [];
    for (const image of list) {
      if (typeof image === "string") collected.push(image);
      else if (image && typeof image === "object" && "url" in image) {
        collected.push(String((image as { url: unknown }).url));
      }
    }
  }
  return collected;
}

describe("missio share metadata", () => {
  it("connect keeps the tab title and uses the poster line for og/twitter, with no default image", () => {
    const meta = connectShareMetadata();
    expect(meta.title).toEqual({ absolute: CONNECT_DOCUMENT_TITLE });
    expect(meta.description).toMatch(/someone from Missio will say hi/i);
    const { og, tw } = titlesOf(meta);
    expect(og.title).toBe(CONNECT_OG_TITLE);
    expect(tw.title).toBe(CONNECT_OG_TITLE);
    expect(og).not.toHaveProperty("images");
    expect(tw).not.toHaveProperty("images");
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it("the public join card is titled “I’d like to serve” and does not set images", () => {
    const meta = joinShareMetadata();
    expect(meta.title).toEqual({ absolute: JOIN_DOCUMENT_TITLE });
    expect(JOIN_OG_TITLE).toBe("I’d like to serve");
    const { og, tw } = titlesOf(meta);
    expect(og.title).toBe("I’d like to serve");
    expect(tw.title).toBe("I’d like to serve");
    expect(og).not.toHaveProperty("images");
    expect(tw).not.toHaveProperty("images");
  });

  it("token-gated metadata stays generic: no person names, no token", () => {
    const meta = missioPrivateShareMetadata(
      "Serving · Missio",
      "Mark the Sundays you can serve."
    );
    const blob = JSON.stringify(meta);
    expect(blob).not.toMatch(/token=/i);
    expect(blob).not.toMatch(/\/serve\/missio\/[A-Za-z0-9_-]{8,}/);
    expect(blob.toLowerCase()).not.toContain("thabo");
    expect(blob.toLowerCase()).not.toContain("sipho");
    expect(meta.title).toEqual({ absolute: "Serving · Missio" });
    const { og } = titlesOf(meta);
    expect(og.title).toBe("Serving · Missio");
    expect(og.description).toBe("Mark the Sundays you can serve.");
  });

  it("private metadata image URLs are the absolute default card and never contain a token segment", () => {
    const token = "s3cret-token-value-abcdef12";
    const meta = missioPrivateShareMetadata(
      "Serving · Missio",
      "Mark the Sundays you can serve."
    );
    const urls = imageUrls(meta);
    expect(urls.length).toBeGreaterThan(0);
    const expected = absoluteDefaultOgImageUrl();
    expect(expected).toMatch(/^https:\/\/www\.ffsahub\.com\/brand\/og-default\.png$/);
    for (const url of urls) {
      expect(url).toBe(expected);
      expect(url).not.toContain(token);
      expect(url).not.toMatch(/\/serve\/missio\//);
      expect(url).not.toMatch(/\[token\]/);
      expect(url).not.toMatch(/opengraph-image/);
    }
  });

  it("preview metadata omits robots so a 404 emits only the not-found noindex tag", () => {
    const meta = missioPreviewShareMetadata(
      "Missio",
      "This preview is not a public page."
    );
    expect(meta).not.toHaveProperty("robots");
    expect(meta.title).toEqual({ absolute: "Missio" });
    const urls = imageUrls(meta);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).toBe(absoluteDefaultOgImageUrl());
    }
  });
});

describe("token and preview Missio routes", () => {
  it("have no per-route opengraph-image whose path would include the token", () => {
    const root = path.join(process.cwd(), "src/app/(public)/serve/missio");
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (name === "opengraph-image.tsx") found.push(path.relative(root, full));
      }
    };
    walk(root);
    for (const file of found) {
      expect(file, file).not.toMatch(/\[token\]/);
      expect(file, file).not.toMatch(/(^|\/)preview\//);
    }
    // Public paper cards remain.
    expect(found).toEqual(expect.arrayContaining([
      "opengraph-image.tsx",
      "join/opengraph-image.tsx",
      "care/opengraph-image.tsx",
      "privacy/opengraph-image.tsx",
    ]));
  });

  it("preview layouts export metadata without robots", async () => {
    const preview = await import("@/app/(public)/serve/missio/preview/layout");
    const join = await import("@/app/(public)/serve/missio/join/preview/layout");
    expect(preview.metadata).not.toHaveProperty("robots");
    expect(join.metadata).not.toHaveProperty("robots");
    expect(preview.metadata.title).toEqual({ absolute: "Missio" });
    expect(join.metadata.title).toEqual({ absolute: "Missio" });
  });
});
