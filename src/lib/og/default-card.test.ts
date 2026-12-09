import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { FFSA_TAGLINE } from "@/lib/brand/ffsa";
import {
  defaultOgCard,
  DEFAULT_OG_CONTENT_TYPE,
  DEFAULT_OG_HEADLINE,
  DEFAULT_OG_SIZE,
} from "./default-card";

describe("defaultOgCard", () => {
  it("uses the FFSA tagline wording, with the approved poster line breaks", () => {
    const words = DEFAULT_OG_HEADLINE.join(" ").toUpperCase();
    const tagline = FFSA_TAGLINE.replace(/\s*·\s*/g, " ");
    expect(words).toBe(tagline);
  });

  it("renders a 1200×630 PNG under 300 KB", async () => {
    const res = await defaultOgCard();
    expect(res.headers.get("content-type")).toBe(DEFAULT_OG_CONTENT_TYPE);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.byteLength).toBeLessThan(300 * 1024);
    const info = await sharp(buf).metadata();
    expect(info.format).toBe("png");
    expect(info.width).toBe(DEFAULT_OG_SIZE.width);
    expect(info.height).toBe(DEFAULT_OG_SIZE.height);
  }, 30_000);

  it("keeps public/brand/og-default.png in sync: 1200×630 PNG under 300 KB", async () => {
    const file = readFileSync(path.join(process.cwd(), "public/brand/og-default.png"));
    expect(file.byteLength).toBeLessThan(300 * 1024);
    const info = await sharp(file).metadata();
    expect(info.format).toBe("png");
    expect(info.width).toBe(DEFAULT_OG_SIZE.width);
    expect(info.height).toBe(DEFAULT_OG_SIZE.height);
    const rendered = Buffer.from(await (await defaultOgCard()).arrayBuffer());
    expect(file.byteLength).toBe(rendered.byteLength);
  }, 30_000);
});
