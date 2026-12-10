import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { OG_SIZE } from "./defaults";
import { OG_PHOTO_MAX_BYTES } from "./og-jpeg";
import {
  STORE_INDEX_COVER_FILE,
  STORE_INDEX_OG_ALT,
  STORE_INDEX_OG_CONTENT_TYPE,
  storeIndexShareCard,
} from "./store-index-card";

describe("store index share card", () => {
  it("ships the bundled cover it draws", () => {
    expect(existsSync(STORE_INDEX_COVER_FILE)).toBe(true);
  });

  it("renders a 1200×630 JPEG under 300 KB that is not a blank card", async () => {
    const res = await storeIndexShareCard();
    expect(res.headers.get("content-type")).toBe(STORE_INDEX_OG_CONTENT_TYPE);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.byteLength).toBeLessThan(OG_PHOTO_MAX_BYTES);
    const info = await sharp(buf).metadata();
    expect(info.format).toBe("jpeg");
    expect(info.width).toBe(OG_SIZE.width);
    expect(info.height).toBe(OG_SIZE.height);

    // Dark ground (the old card was white) with the yellow plate and cover on the right.
    const { data } = await sharp(buf).resize(12, 6, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i];
    expect(sum / data.length).toBeLessThan(110);
    const right = await sharp(buf).extract({ left: 800, top: 100, width: 300, height: 400 }).stats();
    expect(Math.max(...right.channels.map((c) => c.stdev))).toBeGreaterThan(30);
  }, 30_000);

  it("describes the image for screen readers and link previews", () => {
    expect(STORE_INDEX_OG_ALT).toMatch(/Year-End Review/);
    expect(STORE_INDEX_OG_CONTENT_TYPE).toBe("image/jpeg");
  });
});
