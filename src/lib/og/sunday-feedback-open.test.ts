import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OG_SIZE } from "@/lib/og/defaults";
import {
  SUNDAY_FEEDBACK_OPEN_DESCRIPTION,
  SUNDAY_FEEDBACK_OPEN_OG_TITLE,
  SUNDAY_FEEDBACK_OPEN_TITLE,
  parseSundayParam,
  sundayFeedbackOpenImageUrl,
  sundayFeedbackOpenLabel,
  sundayFeedbackOpenShareMetadata,
} from "./sunday-feedback-open";

describe("parseSundayParam", () => {
  it("accepts a real calendar YYYY-MM-DD", () => {
    expect(parseSundayParam("2026-11-29")).toBe("2026-11-29");
    expect(parseSundayParam(["2026-11-29", "ignored"])).toBe("2026-11-29");
    expect(parseSundayParam(" 2026-11-29 ")).toBe("2026-11-29");
  });

  it("rejects missing, malformed or impossible dates", () => {
    for (const value of [
      undefined,
      null,
      "",
      "nope",
      "2026-11-31",
      "2026-13-01",
      "2026-1-9",
      "11-29-2026",
      "2026-11-29T00:00:00Z",
    ]) {
      expect(parseSundayParam(value as string), String(value)).toBeNull();
    }
  });
});

describe("parseSundayParam: Sundays only", () => {
  it("keeps a valid Sunday", () => {
    expect(parseSundayParam("2026-12-06")).toBe("2026-12-06");
  });
  it("rejects a Monday, so the generic card is used", () => {
    expect(parseSundayParam("2026-11-30")).toBeNull();
    expect(sundayFeedbackOpenLabel("2026-11-30")).toBeNull();
  });
  it("rejects 2026-02-29 (not a real date)", () => {
    expect(parseSundayParam("2026-02-29")).toBeNull();
  });
});

describe("sundayFeedbackOpenLabel", () => {
  it("formats a valid date as 'Sunday 29 November'", () => {
    expect(sundayFeedbackOpenLabel("2026-11-29")).toBe("Sunday 29 November");
  });

  it("falls back to null when the date is invalid", () => {
    expect(sundayFeedbackOpenLabel("2026-11-31")).toBeNull();
  });
});

describe("sundayFeedbackOpenShareMetadata", () => {
  it("sets the document title, description, siteName and 1200×630 image for a valid date", () => {
    const meta = sundayFeedbackOpenShareMetadata("2026-11-29");
    expect(meta.title).toEqual({ absolute: SUNDAY_FEEDBACK_OPEN_TITLE });
    expect(meta.description).toBe(SUNDAY_FEEDBACK_OPEN_DESCRIPTION);
    const og = meta.openGraph as {
      title?: string;
      description?: string;
      type?: string;
      siteName?: string;
      images?: { url: string; width: number; height: number }[];
    };
    expect(og.title).toBe("Sunday 29 November");
    expect(og.description).toBe(SUNDAY_FEEDBACK_OPEN_DESCRIPTION);
    expect(og.type).toBe("website");
    expect(og.siteName).toBe("Missio");
    expect(og.images?.[0]?.width).toBe(OG_SIZE.width);
    expect(og.images?.[0]?.height).toBe(OG_SIZE.height);
    expect(og.images?.[0]?.width).toBe(1200);
    expect(og.images?.[0]?.height).toBe(630);
    expect(og.images?.[0]?.url).toBe(sundayFeedbackOpenImageUrl("2026-11-29"));
    expect(og.images?.[0]?.url).toContain("/missio/sunday-feedback/open/og?sunday=2026-11-29");
    expect(og.images?.[0]?.url).toMatch(/^https?:\/\//);
    const twitter = meta.twitter as { card?: string; title?: string; images?: { url: string }[] };
    expect(twitter.card).toBe("summary_large_image");
    expect(twitter.title).toBe("Sunday 29 November");
    expect(twitter.images?.[0]?.url).toBe(og.images?.[0]?.url);
  });

  it("keeps a generic og:title and leaves images unset when the date is missing or invalid", () => {
    for (const value of [undefined, "nope", "2026-11-31"]) {
      const meta = sundayFeedbackOpenShareMetadata(value);
      const og = meta.openGraph as { title?: string; images?: unknown; siteName?: string };
      expect(meta.title).toEqual({ absolute: SUNDAY_FEEDBACK_OPEN_TITLE });
      expect(og.title).toBe(SUNDAY_FEEDBACK_OPEN_OG_TITLE);
      expect(og.images).toBeUndefined();
      expect(og.siteName).toBe("Missio");
    }
  });
});

describe("sunday-feedback open OG routes", () => {
  it("the generic card is force-static", () => {
    const src = readFileSync(
      path.join(process.cwd(), "src/app/missio/sunday-feedback/open/opengraph-image.tsx"),
      "utf8"
    );
    expect(src).toMatch(/export const dynamic = "force-static";/);
  });

  it("the dated route is cached and never force-dynamic", () => {
    const src = readFileSync(
      path.join(process.cwd(), "src/app/missio/sunday-feedback/open/og/route.ts"),
      "utf8"
    );
    expect(src).toMatch(/export const revalidate = 3600;/);
    expect(src).toMatch(/Cache-Control/);
    expect(src).not.toMatch(/force-dynamic/);
  });
});
