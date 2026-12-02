import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  canSendImageDirectly,
  CLAUDE_DIRECT_IMAGE_MAX_BYTES,
  HEIC_MAX_DECODE_PIXELS,
  heicMaxPixelsFromHeader,
  sniffReceiptBytes,
} from "./receipt-logic";
import { cannotLogClickText, cannotLogForTeamText, memberBudgetAskText, noLoggableTeamsText } from "./receipt-copy";
import {
  heicToJpeg,
  prepareClaudeImage,
  stripReceiptLocationMetadata,
  withTimeout,
} from "./receipt-image";

const b = (...bytes: number[]) => Uint8Array.from(bytes);
const t = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));

function heicHeader(brand = "heic"): Uint8Array {
  const buf = new Uint8Array(16);
  buf.set(t("ftyp" + brand), 4);
  return buf;
}

describe("sniffReceiptBytes", () => {
  it("reads magic bytes and ignores any claimed type", () => {
    expect(sniffReceiptBytes(t("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffReceiptBytes(b(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffReceiptBytes(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffReceiptBytes(t("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffReceiptBytes(t("GIF89a"))).toBe("image/gif");
    expect(sniffReceiptBytes(heicHeader())).toBe("image/heic");
    expect(sniffReceiptBytes(heicHeader("mif1"))).toBe("image/heic");
    expect(sniffReceiptBytes(t("MZ\x90\0"))).toBeNull();
    expect(sniffReceiptBytes(b())).toBeNull();
  });

  it("does not treat a PNG as JPEG just because Slack said so", () => {
    const png = b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(sniffReceiptBytes(png)).toBe("image/png");
    expect(canSendImageDirectly(png)).toBe("image/png");
  });

  it("will not send a HEIC (or unknown) buffer to Claude as image/jpeg", () => {
    expect(canSendImageDirectly(heicHeader())).toBeNull();
    expect(canSendImageDirectly(t("not an image"))).toBeNull();
  });

  it("converts oversized JPEGs rather than sending them raw", () => {
    const jpeg = new Uint8Array(CLAUDE_DIRECT_IMAGE_MAX_BYTES + 1);
    jpeg[0] = 0xff;
    jpeg[1] = 0xd8;
    jpeg[2] = 0xff;
    expect(sniffReceiptBytes(jpeg)).toBe("image/jpeg");
    expect(canSendImageDirectly(jpeg)).toBeNull();
  });
});

describe("prepareClaudeImage", () => {
  it("sends a PNG as image/png even when Slack labelled it image/jpeg", async () => {
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    expect(sniffReceiptBytes(png)).toBe("image/png");

    const block = await prepareClaudeImage(png);
    expect(block.source.media_type).toBe("image/png");
    expect(block.source.data).toBe(png.toString("base64"));
  });

  it("converts a JPEG that is too large, and never uses a claimed MIME type", async () => {
    const jpeg = await sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .jpeg()
      .toBuffer();
    const block = await prepareClaudeImage(jpeg);
    expect(block.source.media_type).toBe("image/jpeg");
    expect(Buffer.from(block.source.data, "base64").subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
  });

  it("does not send raw HEIC bytes as image/jpeg; uses the JPEG fallback when conversion fails", async () => {
    const heic = Buffer.from(heicHeader());
    const fallback = await sharp({
      create: { width: 2, height: 2, channels: 3, background: "white" },
    })
      .jpeg()
      .toBuffer();
    const block = await prepareClaudeImage(heic, async () => fallback);
    expect(block.source.media_type).toBe("image/jpeg");
    expect(block.source.data).toBe(fallback.toString("base64"));
    expect(block.source.data).not.toBe(heic.toString("base64"));
  });
});

describe("denial copy", () => {
  it("tells people they need to be on a team, not that they need to be a leader", () => {
    expect(noLoggableTeamsText()).toMatch(/member of any outreach team/i);
    expect(noLoggableTeamsText()).not.toMatch(/co-leader/i);
    expect(cannotLogForTeamText("Zambia Leadership Track '26", ["Daniel Noetzli"])).toBe(
      "You're not on Zambia Leadership Track '26, so I can't log its expenses. Ask Daniel Noetzli, or send them the photo."
    );
    expect(cannotLogClickText([])).toBe("You're not on this team, so you can't log its expenses.");
    expect(memberBudgetAskText("Zambia Leadership Track '26")).toMatch(/send a photo of the slip/);
  });
});

function u32b(n: number): Uint8Array {
  return Uint8Array.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}

function box(type: string, payload: Uint8Array): Uint8Array {
  const buf = new Uint8Array(8 + payload.length);
  const size = buf.length;
  buf.set(u32b(size), 0);
  buf.set(Uint8Array.from([...type].map((c) => c.charCodeAt(0))), 4);
  buf.set(payload, 8);
  return buf;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function heicWithIspe(width: number, height: number): Buffer {
  const ispe = box("ispe", concat(new Uint8Array(4), u32b(width), u32b(height)));
  const meta = box("meta", concat(new Uint8Array(4), box("iprp", box("ipco", ispe))));
  const ftyp = box("ftyp", Uint8Array.from([..."heic"].map((c) => c.charCodeAt(0))));
  return Buffer.from(concat(ftyp, meta));
}

describe("heicToJpeg caps", () => {
  it("refuses a HEIC whose ispe box is over the pixel cap before decoding", async () => {
    const bomb = heicWithIspe(30000, 30000);
    expect(heicMaxPixelsFromHeader(bomb)!).toBeGreaterThan(HEIC_MAX_DECODE_PIXELS);
    await expect(heicToJpeg(bomb)).rejects.toThrow(/too large to decode/i);
  });

  it("times out a hanging conversion", async () => {
    await expect(withTimeout(new Promise(() => {}), 20, "HEIC conversion timed out")).rejects.toThrow(
      "HEIC conversion timed out"
    );
    expect(await withTimeout(Promise.resolve("ok"), 100, "HEIC conversion timed out")).toBe("ok");
  });
});

describe("stripReceiptLocationMetadata", () => {
  it("strips EXIF/GPS from a JPEG and leaves a PDF unchanged", async () => {
    const raw = await sharp({
      create: { width: 12, height: 8, channels: 3, background: { r: 20, g: 40, b: 60 } },
    })
      .jpeg()
      .toBuffer();
    const withExif = await sharp(raw)
      .jpeg()
      .withMetadata({
        exif: {
          IFD0: { Make: "TestCam" },
          IFD3: {
            GPSLatitudeRef: "S",
            GPSLatitude: "26/1 12/1 0/1",
            GPSLongitudeRef: "E",
            GPSLongitude: "28/1 3/1 0/1",
          },
        },
      })
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeTruthy();

    const stripped = await stripReceiptLocationMetadata(withExif, "image/jpeg");
    expect(stripped.contentType).toBe("image/jpeg");
    expect((await sharp(stripped.buffer).metadata()).exif).toBeUndefined();
    expect(stripped.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);

    const pdf = Buffer.from("%PDF-1.7 minimal");
    const kept = await stripReceiptLocationMetadata(pdf, "application/pdf");
    expect(kept.buffer).toBe(pdf);
    expect(kept.contentType).toBe("application/pdf");
  });
});
