import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_OG_IMAGE } from "./defaults";
import { shareMetadata } from "./share-metadata";

describe("shareMetadata", () => {
  it("mirrors title and description onto Open Graph and Twitter, with the default card", () => {
    const meta = shareMetadata("Store", "Books and merch.");
    expect(meta.title).toBe("Store");
    expect(meta.description).toBe("Books and merch.");
    expect(meta.openGraph).toMatchObject({
      title: "Store",
      description: "Books and merch.",
      images: [DEFAULT_OG_IMAGE],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Store",
      description: "Books and merch.",
      images: [DEFAULT_OG_IMAGE],
    });
  });

  it("can set an absolute title and still includes the default card", () => {
    const meta = shareMetadata("Connect · Missio", "Someone will say hi.", {
      absolute: true,
      robots: { index: false, follow: false },
    });
    expect(meta.title).toEqual({ absolute: "Connect · Missio" });
    expect(meta.openGraph?.title).toBe("Connect · Missio");
    expect(meta.openGraph?.images).toEqual([DEFAULT_OG_IMAGE]);
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it("can omit the default card so a sibling opengraph-image can supply images", () => {
    const meta = shareMetadata("Reading", "Read in your browser.", {
      omitDefaultImage: true,
      robots: { index: false },
    });
    expect(meta.openGraph).toMatchObject({
      title: "Reading",
      description: "Read in your browser.",
    });
    expect(meta.openGraph).not.toHaveProperty("images");
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Reading",
    });
    expect(meta.twitter).not.toHaveProperty("images");
    expect(meta.robots).toEqual({ index: false });
  });

});

const TWITTER_TITLE_PAGES = [
  "src/app/(public)/legal/consent/page.tsx",
  "src/app/(public)/apply/status/[token]/page.tsx",
  "src/app/(public)/e/[slug]/thanks/page.tsx",
  "src/app/(public)/legal/delete-account/page.tsx",
  "src/app/(public)/legal/ticket-terms/page.tsx",
  "src/app/(public)/preferences/page.tsx",
  "src/app/(public)/reference/[token]/page.tsx",
  "src/app/(public)/schedule/[token]/page.tsx",
  "src/app/(public)/subscribe/[slug]/page.tsx",
  "src/app/(public)/unsubscribe/page.tsx",
];

describe("pages that used to inherit the root Twitter title", () => {
  it("all ten go through shareMetadata so Twitter title matches Open Graph", () => {
    const root = process.cwd();
    for (const rel of TWITTER_TITLE_PAGES) {
      const text = readFileSync(path.join(root, rel), "utf8");
      expect(text, rel).toContain("shareMetadata(");
    }
  });
});
