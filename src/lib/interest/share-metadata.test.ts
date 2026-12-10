import { describe, expect, it } from "vitest";
import { defaultFormDefinition } from "./types";
import { interestShareMetadata, previewDescription } from "./share-metadata";

const page = { state: "open" as const, slug: "send-night-durban-2026", title: "Send Night Durban 2026: Interest", blurb: "Thinking about coming? Sign up.", coverImageUrl: "https://cdn.example.com/c.jpg", formDefinition: defaultFormDefinition(), opensAt: null, closesAt: null };

describe("interestShareMetadata", () => {
  it("mirrors title, blurb and cover onto Open Graph and Twitter", () => {
    const m = interestShareMetadata({ kind: "ok", page });
    expect(m.title).toBe(page.title);
    expect(m.openGraph).toMatchObject({ title: page.title, description: page.blurb, url: "/interest/send-night-durban-2026", images: [{ url: page.coverImageUrl }] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: page.title, images: [{ url: page.coverImageUrl }] });
  });
  it("falls back to the default card without a cover", () => {
    const m = interestShareMetadata({ kind: "ok", page: { ...page, coverImageUrl: null } });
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
