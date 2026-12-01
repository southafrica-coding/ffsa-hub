import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { defaultOgCard } from "./default-card";
import {
  CONNECT_OG_TITLE_LINES,
  JOIN_OG_TITLE_LINES,
  connectOgCard,
  joinOgCard,
  serveMissioOgCard,
} from "./missio-card";
import { missioPrivateShareCard } from "./missio-share";

async function pngBytes(res: Response) {
  const buf = Buffer.from(await res.arrayBuffer());
  expect(res.headers.get("content-type")).toMatch(/image\/png/);
  expect(buf[0]).toBe(0x89);
  expect(buf[1]).toBe(0x50);
  const info = await sharp(buf).metadata();
  expect(info.width).toBe(1200);
  expect(info.height).toBe(630);
  expect(info.format).toBe("png");
  expect(buf.length).toBeGreaterThan(8_000);
  expect(buf.length).toBeLessThan(300 * 1024);
  return buf;
}

describe("missio public OG cards", () => {
  it("the volunteer title is “I’d like to serve”", () => {
    expect(JOIN_OG_TITLE_LINES.join(" ")).toBe("I’d like to serve");
  });

  it("the connect title matches the approved mockup", () => {
    expect(CONNECT_OG_TITLE_LINES).toEqual(["We’re glad", "you’re here."]);
  });

  it("renders 1200×630 typographic PNGs that are not the default poster", async () => {
    const connectBuf = await pngBytes(await connectOgCard());
    const joinBuf = await pngBytes(await joinOgCard());
    const serveBuf = await pngBytes(await serveMissioOgCard());
    const defBuf = Buffer.from(await (await defaultOgCard()).arrayBuffer());
    expect(connectBuf.equals(joinBuf)).toBe(false);
    expect(connectBuf.equals(serveBuf)).toBe(false);
    expect(joinBuf.equals(serveBuf)).toBe(false);
    expect(connectBuf.equals(defBuf)).toBe(false);
    expect(joinBuf.equals(defBuf)).toBe(false);
    expect(serveBuf.equals(defBuf)).toBe(false);
  });
});

describe("missio private OG card", () => {
  it("token-gated and personal pages use the generic default card", async () => {
    const a = Buffer.from(await (await missioPrivateShareCard()).arrayBuffer());
    const b = Buffer.from(await (await defaultOgCard()).arrayBuffer());
    expect(a.equals(b)).toBe(true);
  });
});
