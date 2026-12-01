import { describe, expect, it } from "vitest";
import {
  CONNECT_DOCUMENT_TITLE,
  CONNECT_OG_TITLE,
  JOIN_DOCUMENT_TITLE,
  JOIN_OG_TITLE,
  connectShareMetadata,
  joinShareMetadata,
  missioPrivateShareMetadata,
  missioShareMetadata,
} from "./missio-share";

function titlesOf(meta: ReturnType<typeof missioShareMetadata>) {
  const og = meta.openGraph as { title?: string; description?: string; images?: unknown };
  const tw = meta.twitter as { title?: string; description?: string; images?: unknown };
  return { og, tw };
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

  it("token-gated metadata stays generic: no person names, no token, no images", () => {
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
    const { og, tw } = titlesOf(meta);
    expect(og.title).toBe("Serving · Missio");
    expect(og.description).toBe("Mark the Sundays you can serve.");
    expect(og).not.toHaveProperty("images");
    expect(tw).not.toHaveProperty("images");
  });
});
