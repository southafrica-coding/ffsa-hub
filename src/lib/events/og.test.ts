import { describe, expect, it } from "vitest";
import {
  formatEventDateRange,
  formatEventOgMeta,
  ogBrandFromEvent,
  wrapPosterTitle,
} from "./og";

describe("ogBrandFromEvent", () => {
  it("honours explicit missio and wild_ones brands", () => {
    expect(ogBrandFromEvent({ brand: "missio" })).toBe("missio");
    expect(ogBrandFromEvent({ brand: "wild_ones" })).toBe("wild_ones");
  });

  it("falls back to slug/title heuristics when brand is empty", () => {
    expect(ogBrandFromEvent({ public_slug: "missostudentcamp2027" })).toBe("missio");
    expect(ogBrandFromEvent({ title: "Missio Students camp" })).toBe("missio");
    expect(ogBrandFromEvent({ public_slug: "wild-ones-youth-camp" })).toBe("wild_ones");
    expect(ogBrandFromEvent({ title: "Wild Ones Youth Camp" })).toBe("wild_ones");
  });

  it("keeps existing brands", () => {
    expect(ogBrandFromEvent({ brand: "preachers" })).toBe("preachers");
    expect(ogBrandFromEvent({ brand: "the_send" })).toBe("the_send");
    expect(ogBrandFromEvent({ brand: "ffsa_camps" })).toBe("ffsa_camps");
    expect(ogBrandFromEvent({ brand: "ff" })).toBe("ff");
  });
});

describe("wrapPosterTitle", () => {
  it("puts 'Missio Students camp' on three lines, matching the mockup", () => {
    expect(wrapPosterTitle("Missio Students camp")).toEqual([
      "Missio",
      "Students",
      "camp",
    ]);
  });

  it("splits four-word titles into two lines (FFSA gathering, Wild Ones camp)", () => {
    expect(wrapPosterTitle("Global Base Leaders Gathering")).toEqual([
      "Global Base",
      "Leaders Gathering",
    ]);
    expect(wrapPosterTitle("Wild Ones Youth Camp")).toEqual([
      "Wild Ones",
      "Youth Camp",
    ]);
  });

  it("packs longer titles and never exceeds four lines", () => {
    const lines = wrapPosterTitle(
      "Fire & Fragrance Global Base Leaders Gathering"
    );
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.length).toBeLessThanOrEqual(4);
    expect(lines.join(" ")).toBe("Fire & Fragrance Global Base Leaders Gathering");
  });
});

describe("formatEventOgMeta", () => {
  it("matches the Missio camp mockup date · location line", () => {
    expect(formatEventDateRange("2027-01-27", "2027-01-30")).toBe("27–30 Jan 2027");
    expect(
      formatEventOgMeta("2027-01-27", "2027-01-30", "Takwasa camp site")
    ).toBe("27–30 Jan 2027  ·  Takwasa camp site");
  });
});
