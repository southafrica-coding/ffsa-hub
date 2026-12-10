import { describe, expect, it } from "vitest";
import { defaultFormDefinition } from "./types";
import { interestShareMetadata, previewDescription } from "./share-metadata";

const page = { slug: "send-night-durban-2026", title: "Send Night Durban 2026: Interest", blurb: "Thinking about coming? Sign up.", cover_image_url: "https://cdn.example.com/c.jpg", form_definition: defaultFormDefinition(), opens_at: null, closes_at: null };

describe("interestShareMetadata", () => {
  it("mirrors title, blurb and cover onto Open Graph and Twitter", () => {
    const m = interestShareMetadata({ kind: "ok", page });
    expect(m.title).toBe(page.title);
    expect(m.openGraph).toMatchObject({ title: page.title, description: page.blurb, url: "/interest/send-night-durban-2026", images: [{ url: page.cover_image_url }] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: page.title, images: [{ url: page.cover_image_url }] });
  });
  it("falls back to the default card without a cover", () => {
    const m = interestShareMetadata({ kind: "ok", page: { ...page, cover_image_url: null } });
    expect(m.openGraph).toMatchObject({ images: [{ url: "/brand/og-default.png" }] });
  });
  it("keeps unknown pages neutral and out of search", () => {
    const m = interestShareMetadata({ kind: "not_available" });
    expect(m.title).toBe("Interest sign-up");
    expect(m.robots).toMatchObject({ index: false });
  });
  it("trims long blurbs on a word", () => {
    const d = previewDescription("word ".repeat(100), 50);
    expect(d.length).toBeLessThanOrEqual(50);
    expect(d.endsWith("…")).toBe(true);
  });
});
