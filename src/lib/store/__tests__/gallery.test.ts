import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { allMappedPhotoSrcs, mainPhotoSrcFor, productPhotosFor } from "../gallery";

const PUBLIC = path.resolve(__dirname, "../../../../public");

describe("store gallery mapping", () => {
  it("gives each cap its own photos first, then the shared back shots", () => {
    const cream = productPhotosFor("ffsa-cap-cream")!.map((p) => path.basename(p.src));
    const brown = productPhotosFor("ffsa-cap-brown")!.map((p) => path.basename(p.src));
    expect(cream).toEqual(["cap-cream-front.webp", "cap-cream-side.webp", "caps-backs-close.webp", "caps-backs-stack.webp"]);
    expect(brown).toEqual(["cap-brown-front.webp", "cap-brown-worn.webp", "caps-backs-close.webp", "caps-backs-stack.webp"]);
  });

  it("the main cover is the first photo", () => {
    expect(mainPhotoSrcFor("ffsa-cap-cream")).toBe(productPhotosFor("ffsa-cap-cream")![0].src);
  });

  it("leaves every other product on its uploaded cover", () => {
    expect(productPhotosFor("yearendreview2026")).toBeNull();
    expect(mainPhotoSrcFor("yearendreview2026")).toBeNull();
  });

  it("every mapped photo exists under public/ and is small", () => {
    for (const src of allMappedPhotoSrcs()) {
      const file = path.join(PUBLIC, src);
      expect(existsSync(file), src).toBe(true);
      expect(statSync(file).size, src).toBeLessThan(150 * 1024);
    }
  });

  it("every photo has alt text", () => {
    for (const list of ["ffsa-cap-cream", "ffsa-cap-brown"].map((s) => productPhotosFor(s)!)) {
      for (const p of list) expect(p.alt.length).toBeGreaterThan(10);
    }
  });
});
