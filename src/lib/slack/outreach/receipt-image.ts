/**
 * A copy of a receipt photo that Claude can read. The original bytes are
 * never overwritten; this is only the payload sent to the model.
 *
 * Slack's mimetype is ignored. We sniff magic bytes and either pass a
 * JPEG/PNG/WebP/GIF through, or convert (including HEIC) to JPEG.
 */

import sharp from "sharp";
import { canSendImageDirectly, sniffReceiptBytes } from "./receipt-logic";

export type ClaudeImageBlock = {
  type: "image";
  source: {
    type: "base64";
    media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
    data: string;
  };
};

const JPEG = { quality: 85 } as const;
const FIT = { fit: "inside" as const, withoutEnlargement: true };

async function resizeToJpeg(buf: Buffer): Promise<Buffer> {
  return sharp(buf).rotate().resize(2000, 2000, FIT).jpeg(JPEG).toBuffer();
}

/** Decode a HEIC/HEIF buffer to JPEG bytes (libheif-js via heic-convert). */
export async function heicToJpeg(original: Buffer): Promise<Buffer> {
  const convert = (await import("heic-convert")).default;
  const out = await convert({ buffer: original, format: "JPEG", quality: 0.85 });
  return Buffer.from(out);
}

/**
 * JPEG bytes Claude can read: sniff, convert HEIC, resize oversized photos.
 * Throws if the buffer cannot be decoded; the caller may fall back to a
 * Slack JPEG thumbnail.
 */
export async function toJpegForClaude(original: Buffer): Promise<Buffer> {
  try {
    return await resizeToJpeg(original);
  } catch (err) {
    if (sniffReceiptBytes(original) !== "image/heic") throw err;
    return resizeToJpeg(await heicToJpeg(original));
  }
}

/**
 * Build the Claude image block from the original file bytes. Never uses
 * a caller-supplied MIME type — only sniffed bytes (or a JPEG we made).
 */
export async function prepareClaudeImage(
  original: Buffer,
  fallbackJpeg?: () => Promise<Buffer>
): Promise<ClaudeImageBlock> {
  const direct = canSendImageDirectly(original);
  if (direct) {
    return {
      type: "image",
      source: { type: "base64", media_type: direct, data: original.toString("base64") },
    };
  }
  try {
    const jpeg = await toJpegForClaude(original);
    return {
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") },
    };
  } catch (err) {
    if (!fallbackJpeg) throw err;
    const buf = await fallbackJpeg();
    return {
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: buf.toString("base64") },
    };
  }
}
