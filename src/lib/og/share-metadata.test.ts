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
});
