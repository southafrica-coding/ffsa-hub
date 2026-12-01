import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { OG_SIZE } from "./defaults";
import { OG_PHOTO_MAX_BYTES } from "./og-jpeg";
import {
  applyMetaLine,
  applyOgCard,
  applyPosterTitle,
  isFfxApplyProgram,
} from "./apply-card";

describe("apply poster copy", () => {
  it("uses the FFX collage for Experience / FFX, not for FFBX or other schools", () => {
    expect(
      isFfxApplyProgram({ code: "FFX", name: "Fire & Fragrance SA Experience 2027" })
    ).toBe(true);
    expect(isFfxApplyProgram({ name: "Fire & Fragrance SA Experience 2027" })).toBe(
      true
    );
    expect(isFfxApplyProgram({ code: "FFBX", name: "FFBX September 2026" })).toBe(
      false
    );
    expect(isFfxApplyProgram({ name: "School of Bible Immersion" })).toBe(false);
    expect(isFfxApplyProgram({ name: "Leadership Track Q1/2027" })).toBe(false);
  });

  it("strips the house name so the poster title matches the mockup", () => {
    expect(applyPosterTitle("Fire & Fragrance SA Experience 2027")).toBe(
      "SA Experience 2027"
    );
    expect(applyPosterTitle("School of Bible Immersion")).toBe(
      "School of Bible Immersion"
    );
  });

  it("says when applications are closed", () => {
    expect(applyMetaLine(true)).toBe("Applications are open");
    expect(applyMetaLine(false)).toBe("Applications are closed");
  });
});

describe("applyOgCard", () => {
  it("renders a 1200×630 FFX JPEG under 300 KB", async () => {
    const res = await applyOgCard({
      title: applyPosterTitle("Fire & Fragrance SA Experience 2027"),
      open: true,
      useFfxGraphic: true,
    });
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.byteLength).toBeLessThan(OG_PHOTO_MAX_BYTES);
    const info = await sharp(buf).metadata();
    expect(info.format).toBe("jpeg");
    expect(info.width).toBe(OG_SIZE.width);
    expect(info.height).toBe(OG_SIZE.height);
  }, 30_000);

  it("renders a typographic PNG when there is no programme graphic", async () => {
    const res = await applyOgCard({
      title: "School of Bible Immersion",
      open: false,
    });
    expect(res.headers.get("content-type")).toMatch(/image\/png/);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.byteLength).toBeLessThan(OG_PHOTO_MAX_BYTES);
    const info = await sharp(buf).metadata();
    expect(info.format).toBe("png");
    expect(info.width).toBe(OG_SIZE.width);
    expect(info.height).toBe(OG_SIZE.height);
  }, 30_000);
});
