import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { logoIsLight } from "./logo-contrast";

describe("logoIsLight", () => {
  it("detects a white mark as light and a black mark as dark", async () => {
    const white = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const black = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
    })
      .png()
      .toBuffer();
    expect(await logoIsLight(white)).toBe(true);
    expect(await logoIsLight(black)).toBe(false);
  });
});
